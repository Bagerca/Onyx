// js/utils/playbackClock.js
/* ============================================================
   ONYX · Часы воспроизведения (как в больших плеерах).
   Натив отдаёт позицию тиками (~500 мс). Между тиками позиция
   считается линейно: anchorPos + elapsed * rate — скорость ровно
   1×, без «догоняющего» лерпа и без порогов пропуска кадров.
   Расхождение с нативом гасится подстройкой фазы (slew) малыми
   долями — глаз не видит; большой скачок (seek/смена трека) —
   мгновенный ресинк. Сталлинг (нет тиков > 2.5 с) замораживает
   полосу, как при буферизации в стриминговых сервисах.
   Один rAF-цикл на все подписки; на паузе цикл остановлен.
   ============================================================ */
import store from '../store.js';
import { clamp } from './helpers.js';

const SEEK_JUMP_S = 1.2;   // больше этого — считаем seek, ресинк мгновенно
const SLEW = 0.35;         // доля ошибки, вносимая за тик (фаза, не скорость)
const STALL_S = 2.5;       // нет тиков дольше — замораживаем полосу

let alive = false, raf = 0, unPos = null, unSub = null;
let anchorPos = 0, anchorAt = 0, rate = 0, lastId = null;
const subs = new Set();

const P = () => store.get().player || {};
const now = () => performance.now();

/* Текущая позиция для UI: линейная экстраполяция от якоря */
export function position() {
  const dur = P().duration || 0;
  let v = anchorPos;
  if (rate > 0) {
    const dt = Math.min((now() - anchorAt) / 1000, STALL_S);
    v = anchorPos + dt * rate;
  }
  return dur > 0 ? clamp(v, 0, dur) : Math.max(0, v);
}

/* Жёсткий ресинк: seek, смена трека, возврат из фона */
export function resync(pos) {
  anchorPos = Math.max(0, Number(pos) || 0);
  anchorAt = now();
  emit();
  kick();
}

function emit() {
  const v = position();
  for (const fn of subs) {
    try { fn(v); }
    catch (e) { console.warn('[PlaybackClock] подписчик упал:', e && e.message); }
  }
}

function stop() {
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
}

function loop() {
  raf = 0;
  if (!alive) return;
  emit();
  if (rate > 0 && !document.hidden && subs.size) raf = requestAnimationFrame(loop);
}

function kick() {
  if (!raf && alive && rate > 0 && !document.hidden && subs.size) raf = requestAnimationFrame(loop);
}

function onTick() {
  const p = P();
  const pos = p.position || 0;
  if (p.currentId !== lastId) {
    lastId = p.currentId;
    anchorPos = pos;
    anchorAt = now();
  } else {
    const predicted = rate > 0
      ? anchorPos + Math.min((now() - anchorAt) / 1000, STALL_S) * rate
      : anchorPos;
    const err = pos - predicted;
    if (Math.abs(err) > SEEK_JUMP_S) {
      anchorPos = pos;
      anchorAt = now();
    } else {
      /* микро-подстройка фазы: типичная ошибка < 50 мс → шаг < 17 мс,
         на полосе это сотые доли пикселя — визуально непрерывно */
      anchorPos = predicted + err * SLEW;
      anchorAt = now();
    }
  }
  rate = p.playing ? 1 : 0;
  if (!p.playing) { anchorPos = pos; anchorAt = now(); }
  emit();
  kick();
}

function onVisibility() {
  if (document.hidden) stop();
  else onTick();
}

/* Подписка на кадры: fn(positionSeconds). Возвращает отписку. */
export function onFrame(fn) {
  subs.add(fn);
  try { fn(position()); } catch { /* noop */ }
  kick();
  return () => {
    subs.delete(fn);
    if (!subs.size) stop();
  };
}

export function init() {
  if (alive) return;
  alive = true;
  if (typeof store.subscribePosition === 'function') unPos = store.subscribePosition(onTick);
  unSub = store.subscribe(['player'], onTick,
    s => [s.player.playing, s.player.currentId, s.player.duration]);
  document.addEventListener('visibilitychange', onVisibility);
  onTick();
  console.log('[PlaybackClock] часы запущены: линейная экстраполяция + slew-коррекция');
}

export function destroy() {
  alive = false;
  stop();
  if (typeof unPos === 'function') unPos();
  if (typeof unSub === 'function') unSub();
  unPos = unSub = null;
  document.removeEventListener('visibilitychange', onVisibility);
  subs.clear();
}

/* TODO: Future Enhancement — rate из натива (playbackSpeed) для
   ускоренного воспроизведения: якорь уже поддерживает rate ≠ 1. */
export default { init, destroy, position, resync, onFrame };