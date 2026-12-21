// js/views/player/progress.js
/* ============================================================
ONYX · Перемотка полного плеера — на общих PlaybackClock.
Заполнение и carrier'ы едут на CSS-переменной --pv-p, все
потребители анимируют только transform, layout на кадр нет.
Время — раз в секунду, не на кадр.
Drag/клавиатура: локальный предпросмотр, commit → seek + resync.
ГЕЙТ СВЕЧЕНИЯ УПРОЩЁН.
Прежняя версия мерила ширину дорожки (ResizeObserver + resize +
density) и гасила хвост пропорционально закрашенному отрезку —
это НЕ убирало ореол за левым краем, а лишь делало его тусклее.
Теперь геометрию держит CSS: мягкий слой обрезан клипом ровно по
краям дорожки, поэтому замер не нужен.
ИЗМЕНЕНО: кончик переехал в ОБЩУЮ технологию components/sliderTip.
Локальные GATE_STEP/quant/setGates удалены — правило гейта теперь
ОДНО на хотбар, перемотку и громкость (sliderTip.tipGate), а
запись --tip-in делает общий драйвер с мемоизацией. Позиция по-
прежнему течёт из --pv-p через CSS-карту (тот же вар красит fill),
поэтому рассинхрон полосы и кончика невозможен.
Жар (пауза) задаёт каскад .pv-root.is-playing → --tip-heat;
плавное остывание живёт в коже .onyx-tip-glow, здесь его нет.
============================================================ */
import store from '../../store.js';
import { fmtTime, clamp } from '../../utils/helpers.js';
import { createTipDriver } from '../../components/sliderTip.js';
import * as cmd from './adapter.js';
import * as clock from '../../utils/playbackClock.js';

export function createProgress(refs) {
  clock.init();
  const P = () => store.get().player;
  let dragging = false, lastCurSec = -1, lastDur = -1;
  /* css-режим: драйвер пишет только гейт, позицию даёт --pv-p. */
  const tip = createTipDriver(refs.seekWrap.querySelector('.onyx-tip'));

  function paint(v) {
    if (dragging) return;
    const d = P().duration || 0;
    const f = d > 0 ? clamp(v / d, 0, 1) : 0;
    refs.progress.style.setProperty('--pv-p', String(f));
    tip.update(f);
    const sec = Math.floor(v);
    if (sec !== lastCurSec) {
      lastCurSec = sec;
      refs.cur.textContent = fmtTime(v);
      refs.seek.value = String(Math.round(f * 1000));
    }
    if (d !== lastDur) {
      lastDur = d;
      refs.dur.textContent = fmtTime(d);
    }
  }

  /* - Drag - */
  const onDown = () => {
    dragging = true;
    refs.seekWrap.classList.add('is-dragging');
  };
  const onInput = () => {
    dragging = true;
    const pct = Number(refs.seek.value) / 1000;
    const sec = (P().duration || 0) * pct;
    refs.progress.style.setProperty('--pv-p', String(pct));
    tip.update(pct);
    refs.cur.textContent = fmtTime(sec);
    refs.bubble.hidden = false;
    refs.bubble.textContent = fmtTime(sec);
    refs.bubble.style.setProperty('--pv-bubble-x', String(pct));
  };
  const onChange = () => {
    const pct = Number(refs.seek.value) / 1000;
    const sec = (P().duration || 0) * pct;
    dragging = false;
    refs.seekWrap.classList.remove('is-dragging');
    refs.bubble.hidden = true;
    lastCurSec = -1;
    try { cmd.seek(sec); }
    catch (e) { console.warn('[PlayerScreen] seek', e && e.message); }
    clock.resync(sec);
    paint(sec);
  };

  refs.seek.addEventListener('pointerdown', onDown);
  refs.seek.addEventListener('input', onInput);
  refs.seek.addEventListener('change', onChange);
  const unFrame = clock.onFrame(paint);
  paint(clock.position());

  /* TODO: Future Enhancement — мини-waveform вместо дорожки:
     пики уже считает триммер, кэш в IndexedDB. */
  return {
    destroy() {
      if (typeof unFrame === 'function') unFrame();
      tip.destroy();
      refs.seek.removeEventListener('pointerdown', onDown);
      refs.seek.removeEventListener('input', onInput);
      refs.seek.removeEventListener('change', onChange);
    }
  };
}
export default { createProgress };