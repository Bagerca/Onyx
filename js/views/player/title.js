// js/views/player/title.js
/* ============================================================
ONYX · Заголовок трека на экране плеера — ОДНА строка, и если
она не влезает, она БЕЖИТ (бегущая строка), а не стоит обрезанной.
Как устроено:
· разметка .pv-title-track > .pv-title-text (+ дубликат при беге);
· замер scrollWidth/clientWidth решает режим: plain / marquee /
  overflow (статичный градиентный хвост, когда движение запрещено);
· бесшовный цикл: сдвиг = ширина оригинала + зазор, поэтому в
  момент перезапуска анимации дубликат стоит ровно там, где был
  оригинал — рывка нет. Пауза 16% цикла в начале, чтобы прочитать;
· скорость постоянная (SPEED_PX_S), длительность считается от
  длины — короткое имя не мелькает, длинное не ползёт вечно;
· тап по названию придерживает строку (читать удобно), отпускание
  продолжает; в фоне (document.hidden) строка тоже стоит;
· режим НЕ пересобирается, если текст и замер не изменились —
  иначе каждое уведомление Store (очередь, теги) рестартило бы бег;
· замер повторяется после догрузки шрифтов (Unbounded меняет
  ширину), на resize, смену плотности и тира.
 reduced-motion и [data-perf="low"] → без движения, статичный хвост.
Полное имя всегда доступно в title-атрибуте.
============================================================ */
const SPEED_PX_S = 34;      // читаемая скорость бега
const MIN_DUR_S = 7;
const MAX_DUR_S = 42;
const EPS = 1;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function createTitle(el) {
if (!el) {
console.warn('[PlayerTitle] элемент заголовка не передан — модуль не смонтирован');
return { set() {}, refresh() {}, destroy() {} };
}

let alive = true;
let raf = 0;
let lastText = '';
let mode = 'plain';
let lastShift = 0;
let held = false;
let track = null;
let first = null;

const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const lowPerf = () => document.documentElement.dataset.perf === 'low';
const motionOk = () => !reduce.matches && !lowPerf();

function syncPaused() {
el.classList.toggle('is-paused', held || document.hidden);
}

function ensureClone() {
if (!track || track.children.length > 1) return;
const clone = document.createElement('span');
clone.className = 'pv-title-text';
clone.setAttribute('aria-hidden', 'true');
clone.textContent = lastText;
track.appendChild(clone);
}

function dropClone() {
if (!track) return;
while (track.children.length > 1) track.removeChild(track.lastChild);
}

/** Пересборка структуры — только при смене текста. */
function build() {
el.textContent = '';
el.classList.remove('is-overflow', 'is-marquee', 'is-paused');
el.style.removeProperty('--pv-title-shift');
el.style.removeProperty('--pv-title-dur');
el.style.removeProperty('--pv-title-gap');
track = document.createElement('span');
track.className = 'pv-title-track';
first = document.createElement('span');
first.className = 'pv-title-text';
first.textContent = lastText;
track.appendChild(first);
el.appendChild(track);
mode = 'plain';
lastShift = 0;
}

function measure() {
raf = 0;
if (!alive || !el.isConnected || !first) return;
const vw = el.clientWidth;
if (!vw) { schedule(); return; }   // раскладка ещё не готова
let w = 0;
try { w = first.getBoundingClientRect().width; }
catch (e) { console.warn('[PlayerTitle] замер не удался:', e && e.message); return; }

const over = w > vw + EPS;
const want = !over ? 'plain' : (motionOk() ? 'marquee' : 'overflow');

if (want === 'marquee') {
const fs = parseFloat(getComputedStyle(el).fontSize) || 24;
const gap = Math.max(24, Math.round(fs * 1.8));
const shift = Math.ceil(w + gap);
if (mode !== 'marquee') {
ensureClone();
el.classList.remove('is-overflow');
el.classList.add('is-marquee');
mode = 'marquee';
console.log('[PlayerTitle] бегущая строка:', Math.round(w), 'px в', vw, 'px');
}
if (shift !== lastShift) {
lastShift = shift;
const dur = clamp(shift / SPEED_PX_S, MIN_DUR_S, MAX_DUR_S);
el.style.setProperty('--pv-title-gap', gap + 'px');
el.style.setProperty('--pv-title-shift', shift + 'px');
el.style.setProperty('--pv-title-dur', dur.toFixed(2) + 's');
}
syncPaused();
return;
}

/* plain / overflow — движения нет, дубликат не нужен. */
dropClone();
el.classList.remove('is-marquee', 'is-paused');
el.style.removeProperty('--pv-title-shift');
el.style.removeProperty('--pv-title-dur');
el.style.removeProperty('--pv-title-gap');
lastShift = 0;
el.classList.toggle('is-overflow', want === 'overflow');
if (mode !== want && want === 'overflow') {
console.log('[PlayerTitle] движение отключено (reduced-motion / low-тир) — статичный хвост');
}
mode = want;
}

function schedule() {
if (!alive || raf) return;
raf = requestAnimationFrame(measure);
}

/** Новый текст: пересборка + замер (один reflow на смену названия). */
function set(text) {
if (!alive) return;
const full = String(text == null ? '' : text);
if (full === lastText && track && el.contains(track)) { schedule(); return; }
lastText = full;
el.title = full;
build();
measure();
schedule();   // подтверждение после раскладки/догрузки шрифтов
}

/* - Придержать строку пальцем/курсором - */
const onHold = () => { held = true; syncPaused(); };
const onRelease = () => { if (!held) return; held = false; syncPaused(); };
el.addEventListener('pointerdown', onHold);
window.addEventListener('pointerup', onRelease);
window.addEventListener('pointercancel', onRelease);

/* - Пересчёт раскладки - */
const onLayout = () => schedule();
window.addEventListener('resize', onLayout);
window.addEventListener('orientationchange', onLayout);
window.addEventListener('onyx:density', onLayout);
window.addEventListener('onyx:perf', onLayout);

const onVisibility = () => syncPaused();
document.addEventListener('visibilitychange', onVisibility);

const onReduce = () => schedule();
try { if (reduce.addEventListener) reduce.addEventListener('change', onReduce); }
catch (_) { /* noop */ }

let fonts = null;
try {
fonts = document.fonts || null;
if (fonts) {
if (typeof fonts.addEventListener === 'function') fonts.addEventListener('loadingdone', onLayout);
if (fonts.ready && typeof fonts.ready.then === 'function') {
fonts.ready.then(() => { if (alive) schedule(); }).catch(() => {});
}
}
} catch (e) { console.warn('[PlayerTitle] document.fonts недоступен:', e && e.message); }

// TODO: Future Enhancement — скорость бега из настроек плотности.
return {
set,
refresh: schedule,
destroy() {
alive = false;
if (raf) { cancelAnimationFrame(raf); raf = 0; }
el.removeEventListener('pointerdown', onHold);
window.removeEventListener('pointerup', onRelease);
window.removeEventListener('pointercancel', onRelease);
window.removeEventListener('resize', onLayout);
window.removeEventListener('orientationchange', onLayout);
window.removeEventListener('onyx:density', onLayout);
window.removeEventListener('onyx:perf', onLayout);
document.removeEventListener('visibilitychange', onVisibility);
try { if (reduce.removeEventListener) reduce.removeEventListener('change', onReduce); } catch (_) { /* noop */ }
try { if (fonts && typeof fonts.removeEventListener === 'function') fonts.removeEventListener('loadingdone', onLayout); }
catch (_) { /* noop */ }
el.classList.remove('is-overflow', 'is-marquee', 'is-paused');
el.style.removeProperty('--pv-title-shift');
el.style.removeProperty('--pv-title-dur');
el.style.removeProperty('--pv-title-gap');
el.textContent = lastText;
track = null;
first = null;
},
};
}

export default { createTitle };