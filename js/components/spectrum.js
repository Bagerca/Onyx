// js/components/spectrum.js
/* ============================================================
   ONYX · ЕДИНЫЙ индикатор спектра (5 палок) для всего приложения.

   ПРИЧИНА РАССИНХРОНА: в библиотеке палки красил этот драйвер
   (реальные полосы visualizer.bands), а на экране плеера жили
   СВОИ палки с собственной CSS-анимацией — они не знали ни про
   трек, ни про позицию, ни про паузу. Дублирование логики.

   ТЕПЕРЬ: один драйвер, один источник данных, одни часы.
   · Источник: visualizer.bands(currentId, position, 5) — нативный FFT
     или web-FFT; при недоступности — детерминированный профиль,
     засеянный id трека (а не Math.random), поэтому палки всегда
     привязаны к треку и одинаковы в библиотеке и в плеере.
   · Позиция: общие PlaybackClock (та же, что у полосы прогресса).
   · Пауза/скрытая вкладка/reduced-motion — палки замирают везде.
   · Пишем только transform (композитор),height/animation гасим
     инлайном с !important, чтобы легаси-кейфреймы не оживали.

   Любой экран подключается двумя способами:
   eqMarkup(playing) — разметка в строке списка;
   mountInto(el)     — нормализация уже существующего контейнера.
   ============================================================ */
import store from '../store.js';
import visualizer from '../services/visualizerService.js';
import * as clock from '../utils/playbackClock.js';

const BARS = 5;
const FRAME_MS = 1000 / 30;      // 30 fps достаточно для 5 полос
const SMOOTH = 0.38;             // доля нового значения за кадр
const IDLE_V = 0.16;
const MIN_V = 0.08, MAX_V = 1;
const NODE_CAP = 80;

const CSS_ID = 'onyx-spectrum-css';
const CSS_VERSION = '2';
const SELECTOR = '[data-onyx-eq], .eq, .onyx-eq, .pv-eq, [data-eq], .track-eq, .col-eq, .mini-eq';

const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

let started = false, raf = 0, lastPaint = 0, collectRaf = 0;
let observer = null, unSub = null;
let nodes = new Map();           // Element → { bars: Element[], last: number[] }
let values = new Array(BARS).fill(IDLE_V);
let lastPlaying = null, lastId = null;

/* ---------- стили драйвера (идемпотентно, версионируется) ---------- */
function ensureStyles() {
  const existing = document.getElementById(CSS_ID);
  if (existing && existing.dataset.v === CSS_VERSION) return;
  if (existing) existing.remove();
  const el = document.createElement('style');
  el.id = CSS_ID;
  el.dataset.v = CSS_VERSION;
  el.textContent = [
    /* Гасим любые легаси-анимации: палками управляет только драйвер. */
    '[data-onyx-eq] > *{animation:none!important;transition:none!important;',
    'transform-origin:bottom center!important;will-change:transform;}',
    /* Каноническая разметка для списков. */
    '.onyx-eq{display:inline-flex;align-items:flex-end;gap:2px;',
    'height:var(--eq-h,14px);width:var(--eq-w,16px);color:var(--accent,currentColor);}',
    '.onyx-eq > i{display:block;flex:1 1 auto;min-width:2px;height:100%;',
    'border-radius:1px;background:currentColor;transform:scaleY(.16);}',
    /* Контейнер без собственной разметки (например, оверлей плеера). */
    '[data-onyx-eq-bare]{display:inline-flex;align-items:flex-end;gap:2px;}',
    '[data-onyx-eq-bare] > *{display:block;flex:1 1 auto;min-width:2px;',
    'height:100%;border-radius:1px;background:currentColor;}',
  ].join('');
  document.head.appendChild(el);
}

/* ---------- публичная разметка и нормализация ---------- */

/** Разметка индикатора для строки списка/коллекции/мини-плеера. */
export function eqMarkup(playing) {
  ensureStarted();
  return '<span class="eq onyx-eq" data-onyx-eq data-playing="' + (playing ? 1 : 0) +
    '" aria-hidden="true">' + '<i></i>'.repeat(BARS) + '</span>';
}

/**
 * Подключает уже существующий контейнер (оверлей на обложке плеера).
 * Сохраняет легаси-тег детей, чтобы не сломать чужие селекторы,
 * но приводит количество к пяти и снимает автономную анимацию.
 */
export function mountInto(el) {
  if (!el || el.nodeType !== 1) return null;
  ensureStarted();
  if (el.querySelector('canvas, svg, img, video')) {
    console.warn('[Spectrum] контейнер со сложным контентом — не трогаю');
    return null;
  }
  const kids = Array.from(el.children);
  const tag = kids.length ? kids[0].tagName.toLowerCase() : 'i';
  if (kids.length !== BARS) {
    el.innerHTML = ('<' + tag + '></' + tag + '>').repeat(BARS);
    if (!kids.length) el.setAttribute('data-onyx-eq-bare', '');
  }
  el.setAttribute('data-onyx-eq', '');
  collectSoon();
  return el;
}

/** Немедленно исключает контейнер из драйвера (размонтирование экрана). */
export function release(el) {
  if (el) nodes.delete(el);
  if (!nodes.size) stop();
}

export function refresh() { collectSoon(); kick(); }
export function bars() { return BARS; }

/* ---------- сбор узлов ---------- */
function eligible(el) {
  if (!el || el.nodeType !== 1) return false;
  const n = el.children.length;
  if (n < 1 || n > 8) return false;
  return !el.querySelector('canvas, svg, img, video, input, button');
}

function prepare(el) {
  const barsEls = Array.from(el.children).slice(0, BARS);
  if (!barsEls.length) return null;
  // Контейнер без высоты → задаём её, иначе scaleY нечего масштабировать.
  if (el.clientHeight < 2 && !el.hasAttribute('data-onyx-eq-bare')) {
    el.style.setProperty('height', 'var(--eq-h, 14px)', 'important');
  }
  for (const b of barsEls) {
    b.style.setProperty('animation', 'none', 'important');
    b.style.setProperty('transition', 'none', 'important');
    b.style.setProperty('height', '100%', 'important');
    b.style.setProperty('min-height', '2px', 'important');
    b.style.setProperty('transform-origin', 'bottom center', 'important');
  }
  return { bars: barsEls, last: new Array(barsEls.length).fill(-1) };
}

function collect() {
  collectRaf = 0;
  const found = document.querySelectorAll(SELECTOR);
  const next = new Map();
  for (const el of found) {
    if (next.size >= NODE_CAP) break;
    if (!eligible(el)) continue;
    el.setAttribute('data-onyx-eq', '');
    const prev = nodes.get(el);
    const ready = prev && prev.bars.length === Math.min(BARS, el.children.length)
      ? prev : prepare(el);
    if (ready) next.set(el, ready);
  }
  nodes = next;
  if (nodes.size) kick(); else stop();
}

function collectSoon() {
  if (collectRaf) return;
  collectRaf = requestAnimationFrame(collect);
}

/* ---------- данные ---------- */
function seedOf(id) {
  const s = String(id || 'idle');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

/** Детерминированный запасной профиль: зависит от трека и позиции. */
function localBands(t, seed) {
  const out = new Array(BARS);
  for (let i = 0; i < BARS; i++) {
    const w = 0.85 + i * 0.41;
    const ph = ((seed >>> (i * 4)) % 997) / 997 * Math.PI * 2;
    const swing = Math.abs(Math.sin(t * w + ph));
    const slow = 0.62 + 0.38 * Math.sin(t * 0.63 + i * 1.1);
    out[i] = clamp(0.22 + 0.72 * swing * slow, MIN_V, MAX_V);
  }
  return out;
}

function valid(arr) {
  if (!arr || arr.length < BARS) return false;
  for (let i = 0; i < BARS; i++) if (!Number.isFinite(arr[i])) return false;
  return true;
}

function clockPos() {
  try {
    if (typeof clock.position === 'function') return clock.position() || 0;
  } catch (_) { /* часы ещё не подняты */ }
  return store.get().player.position || 0;
}

/* ---------- отрисовка ---------- */
function paint(active) {
  for (const [el, rec] of nodes) {
    if (!el.isConnected) { nodes.delete(el); continue; }
    const flag = active ? '1' : '0';
    if (el.dataset.playing !== flag) el.dataset.playing = flag;
    for (let i = 0; i < rec.bars.length; i++) {
      const v = values[i] == null ? IDLE_V : values[i];
      if (Math.abs(v - rec.last[i]) < 0.008) continue;
      rec.last[i] = v;
      rec.bars[i].style.setProperty('transform', 'scaleY(' + v.toFixed(3) + ')', 'important');
    }
  }
}

function frame(ts) {
  raf = 0;
  if (!started) return;
  if (!nodes.size) return;
  if (document.hidden) return;

  const p = store.get().player;
  const active = !!p.playing && !reduce.matches && !!p.currentId;

  if (ts - lastPaint < FRAME_MS) { schedule(); return; }
  lastPaint = ts;

  let target = null;
  if (active) {
    try { target = visualizer.bands(p.currentId, clockPos(), BARS); }
    catch (e) { target = null; }
    if (!valid(target)) target = localBands(clockPos(), seedOf(p.currentId));
  }

  for (let i = 0; i < BARS; i++) {
    const want = active ? clamp(target[i], MIN_V, MAX_V) : IDLE_V;
    values[i] = values[i] + (want - values[i]) * (active ? SMOOTH : 1);
  }
  paint(active);

  if (active) schedule();
}

function schedule() { if (!raf && started) raf = requestAnimationFrame(frame); }
function stop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } }
function kick() { lastPaint = 0; schedule(); }

/* ---------- жизненный цикл ---------- */
function onState() {
  const p = store.get().player;
  if (p.currentId !== lastId) { lastId = p.currentId; values.fill(IDLE_V); }
  if (p.playing !== lastPlaying) { lastPlaying = !!p.playing; }
  kick();
}

function onVisibility() { if (document.hidden) stop(); else kick(); }

export function init() {
  if (started) return;
  started = true;
  ensureStyles();

  observer = new MutationObserver(records => {
    for (const r of records) {
      if (r.addedNodes.length || r.removedNodes.length) { collectSoon(); return; }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });

  unSub = store.subscribe(['player'], onState, s => [s.player.playing, s.player.currentId]);
  document.addEventListener('visibilitychange', onVisibility);
  reduce.addEventListener?.('change', kick);

  collect();
  kick();
  console.log('[Spectrum] единый драйвер запущен: библиотеке и плееру одни полосы');
}

function ensureStarted() { if (!started) init(); }

export function destroy() {
  started = false;
  stop();
  if (collectRaf) { cancelAnimationFrame(collectRaf); collectRaf = 0; }
  if (observer) { observer.disconnect(); observer = null; }
  if (typeof unSub === 'function') unSub();
  unSub = null;
  document.removeEventListener('visibilitychange', onVisibility);
  nodes.clear();
}

// TODO: Future Enhancement — число полос из настроек (5/10/20) и нативный FFT 1024.
export default { init, destroy, refresh, release, eqMarkup, mountInto, bars };