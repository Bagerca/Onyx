/* ============================================================
ONYX · Спектр-индикатор. Один rAF-цикл на всё приложение.
ОПТИМИЗАЦИЯ:
· MutationObserver больше НЕ висит на document.body — только на
  #outlet, с debounce 200 мс и только когда идёт воспроизведение.
  Раньше любая DOM-мутация (в т.ч. innerHTML иконок каждые 500 мс)
  запускала полный querySelectorAll по документу.
· Пишем CSS-переменные только если значение изменилось.
· fps зависит от тира устройства; при document.hidden цикл спит.
============================================================ */
import store from '../store.js';
import visualizer from '../services/visualizerService.js';
import perf from '../utils/perf.js';

const BARS = 5;
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
let nodes = [], raf = 0, last = 0, lastTs = 0, idle = 0, booted = false;
let collectTimer = 0, lastCollect = 0;
const vals = new Float32Array(BARS).fill(0.16);
let bass = 0, clock = 0, lastPos = -1;
const written = new WeakMap();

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
  lastCollect = performance.now();
  try {
    const root = document.getElementById('outlet') || document.body;
    nodes = Array.from(root.querySelectorAll('.eq'));
    nodes.forEach(normalize);
    if (nodes.length && store.get().player.playing) start();
  } catch (e) { console.warn('[Spectrum] collect', e); }
}

function queueCollect() {
  if (collectTimer) return;
  const wait = Math.max(0, 200 - (performance.now() - lastCollect));
  collectTimer = setTimeout(() => { collectTimer = 0; collect(); }, wait);
}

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
    let prev = written.get(el);
    if (!prev) { prev = { bass: -1, v: new Float32Array(BARS).fill(-1) }; written.set(el, prev); }
    const b = Math.round(bass * 1000) / 1000;
    if (prev.bass !== b) { el.style.setProperty('--bass', b.toFixed(3)); prev.bass = b; }
    const bars = el.children;
    for (let i = 0; i < BARS && i < bars.length; i++) {
      const v = Math.round(vals[i] * 1000) / 1000;
      if (prev.v[i] !== v) { bars[i].style.setProperty('--v', v.toFixed(3)); prev.v[i] = v; }
    }
  }
}

function frame(ts) {
  raf = requestAnimationFrame(frame);
  const step = perf.caps().spectrumFrameMs;
  if (ts - last < step) return;
  const dt = lastTs ? Math.min(0.25, (ts - lastTs) / 1000) : step / 1000;
  lastTs = ts; last = ts;

  if (document.hidden) { stop(); return; }
  if (!nodes.length) { stop(); return; }
  if (!nodes.some(n => n.isConnected)) { queueCollect(); stop(); return; }

  const p = store.get().player;
  const active = !!p.playing && !reduce.matches;
  const pos = p.position || 0;
  if (Math.abs(pos - lastPos) > 0.35) { clock = pos; lastPos = pos; }
  else if (active) clock += dt;

  let target = null;
  if (active) {
    try { target = visualizer.bands(p.currentId, clock, BARS); } catch { target = null; }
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
  if (!active) { idle = moving ? 0 : idle + 1; if (idle > 18) stop(); } else idle = 0;
}

export function start() {
  if (raf || document.hidden) return;
  last = 0; lastTs = 0; idle = 0;
  if (!nodes.length) collect();
  raf = requestAnimationFrame(frame);
}
export function stop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } }

let mo = null;
export function init() {
  if (booted) return;
  booted = true;
  try {
    const root = document.getElementById('outlet');
    if (root && typeof MutationObserver !== 'undefined') {
      mo = new MutationObserver(() => { if (store.get().player.playing) queueCollect(); });
      mo.observe(root, { childList: true, subtree: true });
    }
    store.subscribe(['player'], s => { if (s.player.playing) start(); else queueCollect(); },
      s => [s.player.playing, s.player.currentId]);
    window.addEventListener('onyx:route', queueCollect);
    window.addEventListener('onyx:density', queueCollect);
    window.addEventListener('onyx:perf', () => { last = 0; });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop();
      else if (store.get().player.playing) start();
    });
    collect();
    console.log('[Spectrum] драйвер запущен (scoped observer)');
  } catch (e) { console.error('[Spectrum] init', e); }
}

export default { init, start, stop, eqMarkup };