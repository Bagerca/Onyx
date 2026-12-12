/* ============================================================
ONYX · Спектр-индикатор. Один rAF-цикл на всё приложение.
· Нормализует любой legacy `.eq` (3 полосы) до 5 полос.
· Пишет только CSS-переменные: --v на полосу, --bass на контейнер.
  Никаких чтений layout в кадре — только transform/opacity.
· Высокоточный такт: между обновлениями Store (250–500 мс) время
  идёт своим счётчиком, поэтому движение плавное, а не ступеньками.
· Любой сбой анализатора → локальный генератор, полосы не замирают.
· data-live снимает CSS-fallback, когда драйвер взял элемент.
· 30 fps достаточно и экономит батарею; на паузе цикл засыпает.
============================================================ */
import store from '../store.js';
import visualizer from '../services/visualizerService.js';

const BARS = 5;
const FRAME_MS = 33;
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
let nodes = [], raf = 0, last = 0, lastTs = 0, idle = 0, collectQueued = false, booted = false;
const vals = new Float32Array(BARS).fill(0.16);
let bass = 0, clock = 0, lastPos = -1;

export function eqMarkup(playing = false) {
return `<span class="eq${playing ? '' : ' is-paused'}" data-eq aria-hidden="true">${'<i></i>'.repeat(BARS)}</span>`;
}

function normalize(el) {
if (el.dataset.eqReady === '1') return;
while (el.children.length < BARS) el.appendChild(document.createElement('i'));
while (el.children.length > BARS) el.lastElementChild.remove();
el.dataset.eqReady = '1';
el.setAttribute('aria-hidden', 'true');
}

function collect() {
try {
nodes = Array.from(document.querySelectorAll('.eq'));
nodes.forEach(normalize);
if (nodes.length) start();
} catch (e) { console.warn('[Spectrum] collect', e); }
}

function queueCollect() {
if (collectQueued) return;
collectQueued = true;
requestAnimationFrame(() => { collectQueued = false; collect(); });
}

/* Аварийный генератор — работает без анализатора и без Store */
function localBands(t, active) {
const out = new Array(BARS);
for (let i = 0; i < BARS; i++) {
out[i] = active ? 0.2 + 0.62 * Math.abs(Math.sin(t * (1.6 + i * 0.55) + i * 1.1)) : 0.14;
}
return out;
}

function write() {
for (const el of nodes) {
if (!el.isConnected) continue;
if (el.dataset.live !== '1') el.dataset.live = '1';
el.style.setProperty('--bass', bass.toFixed(3));
const bars = el.children;
for (let i = 0; i < BARS && i < bars.length; i++) bars[i].style.setProperty('--v', vals[i].toFixed(3));
}
}

function frame(ts) {
raf = requestAnimationFrame(frame);
if (ts - last < FRAME_MS) return;
const dt = lastTs ? Math.min(0.25, (ts - lastTs) / 1000) : 0.033;
lastTs = ts; last = ts;
if (!nodes.length) { stop(); return; }
if (!nodes.some(n => n.isConnected)) { queueCollect(); return; }

const p = store.get().player;
const active = !!p.playing && !reduce.matches;
const pos = p.position || 0;
// Рассинхрон (перемотка/смена трека) — берём позицию Store, иначе идём своим тактом
if (Math.abs(pos - lastPos) > 0.35) { clock = pos; lastPos = pos; }
else if (active) clock += dt;

let target = null;
if (active) {
try { target = visualizer.bands(p.currentId, clock, BARS); } catch (e) { target = null; }
if (!target || target.some(v => !Number.isFinite(v))) target = localBands(clock, true);
}
if (!target) target = localBands(clock, false);

let moving = false;
for (let i = 0; i < BARS; i++) {
const t = Math.max(0.04, Math.min(1, target[i]));
const next = vals[i] + (t - vals[i]) * (active ? 0.38 : 0.14);
if (Math.abs(next - vals[i]) > 0.002) moving = true;
vals[i] = next;
}
const bTarget = active ? (target[0] * 0.7 + (target[1] || 0) * 0.3) : 0;
bass += (bTarget - bass) * (active ? 0.3 : 0.12);
write();

if (!active) { idle = moving ? 0 : idle + 1; if (idle > 24) stop(); } else idle = 0;
}

export function start() { if (!raf) { last = 0; lastTs = 0; idle = 0; raf = requestAnimationFrame(frame); } }
export function stop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } }

const mo = new MutationObserver(queueCollect);
export function init() {
if (booted) return;
booted = true;
try {
if (document.body) mo.observe(document.body, { childList: true, subtree: true });
store.subscribe(['player'], s => { if (s.player.playing) start(); });
window.addEventListener('onyx:route', queueCollect);
window.addEventListener('onyx:density', queueCollect);
collect();
console.log('[Spectrum] драйвер запущен');
} catch (e) { console.error('[Spectrum] init', e); }
}
export default { init, start, stop, eqMarkup };

init();