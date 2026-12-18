// js/components/spectrum.js
/* ============================================================
ONYX · ЕДИНЫЙ индикатор играющего трека — ПУЛЬСИРУЮЩАЯ ТОЧКА.

ФИКС «КАЧЕСТВО ПАДАЕТ»: слои рисовались в РАЗМЕРЕ ЯДРА (7px) и
раздувались transform: scale(3.2). Браузер растеризует слой по
его layout-размеру, а GPU растягивает готовую текстуру — рамка
1px превращалась в мыльное пятно 3px, ореол плыл. Теперь каждый
слой свёрстан в СВОЁМ МАКСИМАЛЬНОМ размере и анимируется scale
СТРОГО ВНИЗ (0.26…1.0). Увеличения текстуры нет ни на одном
кадре — на пике слой ровно 1:1, кольцо и ядро остаются резкими.
Кольцо больше не border, а мягкая радиальная полоса-градиент:
при уменьшении она держит форму и не истончается в нитку.

ФИКС «ОБРЕЗАЕТСЯ НА ГРАНИЦАХ»: эффект выходил за габарит
контейнера (20×16) и попадал под overflow скролл-контейнера
(.vlist режет обе оси) — на верхней/нижней кромке списка волны
срезало «периодически», по позиции прокрутки. Теперь весь
эффект целиком внутри квадрата --pulse-dot: слои не выходят за
контейнер, контейнер не выходит за строку, строка не выходит
за список. Обрезать нечего ни на одной позиции скролла.

ТРИГГЕРЫ: бас-огибающая → размер ядра и яркость ореола; удар
(onset: производная баса + спектральный поток + порог энергии)
→ расходящееся кольцо, сила кольца = сила удара; общий уровень
→ радиус ореола; фаза темпа (PLL) → микро-дыхание между ударами;
слышимость (playing && !muted && volume>0) → при нуле громкости
индикатор честно засыпает.

Производительность: только transform/opacity, один rAF на всё
приложение, dt-сглаживание, запись только при реальном изменении.
will-change включается классом .is-live и снимается в покое —
композиторные слои не висят, когда анимации нет.
Тиры: high — 3 кольца, mid — 2, low/reduced-motion — статика.

Контракт прежний: eqMarkup / mountInto / release / refresh /
bars / init / destroy — trackCard, trackList и плеер не меняются.
============================================================ */
import store from '../store.js';
import visualizer from '../services/visualizerService.js';
import * as clock from '../utils/playbackClock.js';
import perf from '../utils/perf.js';
import { createPulseSignal, saturate } from '../services/pulseSignal.js';

const BARS = 5;                  // число анализируемых полос (контракт прежний)
const WAVES = 3;                 // кольцевых слотов на индикатор
const WAVE_LIFE = 0.62;          // секунд жизни кольца
const WAVE_GAP = 0.11;           // минимальный интервал между кольцами
const SILENT_VOLUME = 0.005;
const CORE_REST = 0.40;          // размер ядра в покое (доля от максимума)
const WAVE_MIN = 0.26;           // кольцо рождается таким и растёт до 1.0
const NODE_CAP = 80;
const TAU = Math.PI * 2;
const GAIN = { calm: 0.55, normal: 1, strong: 1.7 };

const CSS_ID = 'onyx-spectrum-css';
const CSS_VERSION = '4';
const SELECTOR = '[data-onyx-eq], .eq, .onyx-eq, .pv-eq, [data-eq], .track-eq, .col-eq, .mini-eq';
const MARKUP = '<i class="pd-wave"></i><i class="pd-wave"></i><i class="pd-wave"></i>' +
  '<i class="pd-halo"></i><i class="pd-core"></i>';

const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

let started = false, raf = 0, lastTs = 0, collectRaf = 0;
let observer = null, unSub = null;
let nodes = new Map();           // Element → { core, halo, waves[], last{} }
let signal = null;
let waveCap = WAVES;
let lastId = null, lastAudible = null;
let time = 0, sinceWave = 99;
const waves = [];                // общее состояние колец: { t, k }
for (let i = 0; i < WAVES; i++) waves.push({ t: 1, k: 0 });

const P = () => store.get().player;
const S = () => store.get().settings;
const gain = () => GAIN[S().pulseGain] || 1;
const lowTier = () => document.documentElement.dataset.perf === 'low';
const motionOk = () => !reduce.matches && !lowTier();

/* ---------- слышимость ---------- */
function volumeOf() { return clamp(Number(P().volume ?? 1), 0, 1); }
function audible() { return !P().muted && volumeOf() > SILENT_VOLUME; }
function audioGain() {
  if (!audible()) return 0;
  return 0.35 + 0.65 * Math.sqrt(volumeOf());
}

/* ---------- стили драйвера (идемпотентно, версионируется) ---------- */
function ensureStyles() {
  const existing = document.getElementById(CSS_ID);
  if (existing && existing.dataset.v === CSS_VERSION) return;
  if (existing) existing.remove();
  const el = document.createElement('style');
  el.id = CSS_ID;
  el.dataset.v = CSS_VERSION;
  /* Гашение легаси-анимаций + страховка геометрии. Кожа — в list.css.
     will-change только под .is-live: в покое слои не держим. */
  el.textContent = [
    '[data-onyx-eq] > *{animation:none!important;transition:none!important;}',
    '[data-onyx-eq].is-live > *{will-change:transform,opacity;}',
    '[data-onyx-eq]{position:relative;display:grid;place-items:center;',
    'width:var(--pulse-dot,30px);height:var(--pulse-dot,30px);flex:none;overflow:visible;}',
    '[data-onyx-eq] > i{position:absolute;border-radius:50%;pointer-events:none;}',
  ].join('');
  document.head.appendChild(el);
}

/* ---------- публичная разметка и нормализация ---------- */
/** Разметка индикатора для строки списка/коллекции/очереди. */
export function eqMarkup(playing) {
  ensureStarted();
  return '<span class="eq onyx-eq" data-onyx-eq data-playing="' + (playing ? 1 : 0) +
    '" aria-hidden="true">' + MARKUP + '</span>';
}

/** Подключает уже существующий контейнер (оверлей на обложке плеера). */
export function mountInto(el) {
  if (!el || el.nodeType !== 1) return null;
  ensureStarted();
  if (el.querySelector('canvas, svg, img, video')) {
    console.warn('[Spectrum] контейнер со сложным контентом — не трогаю');
    return null;
  }
  if (!el.querySelector('.pd-core')) el.innerHTML = MARKUP;
  el.setAttribute('data-onyx-eq', '');
  collectSoon();
  return el;
}

/** Немедленно исключает контейнер из драйвера (размонтирование экрана). */
export function release(el) {
  if (el) {
    nodes.delete(el);
    try { el.classList.remove('is-live'); } catch (_) { /* noop */ }
  }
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
  /* Легаси-разметка (5 палок) или пустой контейнер → пересобираем. */
  if (!el.querySelector('.pd-core')) el.innerHTML = MARKUP;
  const core = el.querySelector('.pd-core');
  const halo = el.querySelector('.pd-halo');
  const waveEls = Array.from(el.querySelectorAll('.pd-wave')).slice(0, WAVES);
  if (!core || !halo || !waveEls.length) return null;
  el.classList.remove('is-live');
  for (const w of waveEls) w.style.setProperty('opacity', '0', 'important');
  return {
    core, halo, waves: waveEls,
    last: { core: -1, haloS: -1, haloA: -1, wave: waveEls.map(() => ({ s: -1, a: -1 })) },
  };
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
    const ready = prev && prev.core.isConnected && prev.halo.isConnected ? prev : prepare(el);
    if (ready) next.set(el, ready);
  }
  for (const el of nodes.keys()) if (!next.has(el)) { try { el.classList.remove('is-live'); } catch (_) { /* noop */ } }
  nodes = next;
  if (nodes.size) kick(); else stop();
}

function collectSoon() {
  if (collectRaf) return;
  collectRaf = requestAnimationFrame(collect);
}

/* ---------- данные ---------- */
function clockPos() {
  try { if (typeof clock.position === 'function') return clock.position() || 0; }
  catch (_) { /* часы ещё не подняты */ }
  return P().position || 0;
}

/* ---------- отрисовка (scale НИКОГДА не превышает 1) ---------- */
function writeCore(rec, scale) {
  if (Math.abs(scale - rec.last.core) < 0.003) return;
  rec.last.core = scale;
  rec.core.style.setProperty('transform', 'scale(' + scale.toFixed(3) + ')', 'important');
}
function writeHalo(rec, scale, alpha) {
  if (Math.abs(scale - rec.last.haloS) > 0.004) {
    rec.last.haloS = scale;
    rec.halo.style.setProperty('transform', 'scale(' + scale.toFixed(3) + ')', 'important');
  }
  if (Math.abs(alpha - rec.last.haloA) > 0.004) {
    rec.last.haloA = alpha;
    rec.halo.style.setProperty('opacity', alpha.toFixed(3), 'important');
  }
}
function writeWave(el, memo, scale, alpha) {
  if (Math.abs(scale - memo.s) > 0.004) {
    memo.s = scale;
    el.style.setProperty('transform', 'scale(' + scale.toFixed(3) + ')', 'important');
  }
  if (Math.abs(alpha - memo.a) > 0.004) {
    memo.a = alpha;
    el.style.setProperty('opacity', alpha.toFixed(3), 'important');
  }
}
function setLive(el, on) {
  if (el.classList.contains('is-live') === on) return;
  el.classList.toggle('is-live', on);
}

/** Покой: маленькая тусклая точка, колец нет, rAF не крутится. */
function paintRest() {
  for (const [el, rec] of nodes) {
    if (!el.isConnected) { nodes.delete(el); continue; }
    el.dataset.playing = '0';
    el.classList.add('is-paused');
    setLive(el, false);
    writeCore(rec, CORE_REST);
    writeHalo(rec, 0.6, 0);
    for (let i = 0; i < rec.waves.length; i++) writeWave(rec.waves[i], rec.last.wave[i], WAVE_MIN, 0);
  }
}

/** Статика для eco-тира / reduced-motion: точка есть, движения нет. */
function paintStatic(active) {
  for (const [el, rec] of nodes) {
    if (!el.isConnected) { nodes.delete(el); continue; }
    el.dataset.playing = active ? '1' : '0';
    el.classList.toggle('is-paused', !active);
    setLive(el, false);
    writeCore(rec, active ? 0.82 : CORE_REST);
    writeHalo(rec, 0.9, active ? 0.30 : 0);
    for (let i = 0; i < rec.waves.length; i++) writeWave(rec.waves[i], rec.last.wave[i], WAVE_MIN, 0);
  }
}

function paintLive(f, active) {
  const g = gain();
  const B = saturate(f.bass * g);
  const L = saturate(f.level * g);
  const H = clamp(f.beat * g, 0, 1.3);

  /* Дыхание в такт + медленное «живое» колебание в тишине. */
  const dance = active ? 0.05 * Math.sin(f.phase * TAU) * (0.3 + L) : 0;
  const breath = active ? 0.03 * Math.sin(time * 0.9) * (1 - L) : 0;

  const core = active
    ? clamp(CORE_REST + B * 0.34 + H * 0.22 + dance + breath, 0.34, 1)
    : CORE_REST;
  const haloS = clamp(0.58 + L * 0.28 + B * 0.14, 0.5, 1);
  const haloA = active ? clamp(0.14 + B * 0.44 + H * 0.28, 0, 1) : 0;

  for (const [el, rec] of nodes) {
    if (!el.isConnected) { nodes.delete(el); continue; }
    const flag = active ? '1' : '0';
    if (el.dataset.playing !== flag) el.dataset.playing = flag;
    el.classList.toggle('is-paused', !active);
    setLive(el, active);
    writeCore(rec, core);
    writeHalo(rec, haloS, haloA);
    for (let i = 0; i < rec.waves.length; i++) {
      const w = waves[i];
      if (i >= waveCap || !w || w.t >= 1) {
        writeWave(rec.waves[i], rec.last.wave[i], WAVE_MIN, 0);
        continue;
      }
      const ease = 1 - Math.pow(1 - w.t, 2.2);           // быстрый старт, мягкий финиш
      const s = WAVE_MIN + ease * (1 - WAVE_MIN);        // 0.26 → 1.0, без апскейла
      const a = Math.pow(1 - w.t, 1.4) * (0.34 + 0.54 * w.k);
      writeWave(rec.waves[i], rec.last.wave[i], s, a);
    }
  }
}

/* ---------- драйвер ---------- */
function schedule() { if (!raf && started) raf = requestAnimationFrame(frame); }
function stop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } lastTs = 0; }
function kick() { stop(); schedule(); }

function settled() {
  const st = signal.state;
  return st.bass < 0.004 && st.level < 0.004 && st.beat < 0.004 &&
    waves.every(w => w.t >= 1);
}

function frame(ts) {
  raf = 0;
  if (!started || !nodes.size || document.hidden) return;

  const p = P();
  const active = !!p.playing && !!p.currentId && audible();

  if (!motionOk()) { paintStatic(active); return; }

  const dt = lastTs ? clamp((ts - lastTs) / 1000, 0.001, 0.1) : 1 / 60;
  lastTs = ts;
  time += dt;
  sinceWave += dt;

  if (!active && settled()) { paintRest(); return; }

  let bands = null;
  if (active) {
    try { bands = visualizer.bands(p.currentId, clockPos(), BARS); }
    catch (_) { bands = null; }
  }
  const f = signal.push(bands, dt, active, audioGain());

  /* Кольцо на удар: занимаем самый «доживший» слот. */
  if (active && f.beatEdge && sinceWave >= WAVE_GAP) {
    let idx = 0, best = -1;
    for (let i = 0; i < waveCap; i++) if (waves[i].t > best) { best = waves[i].t; idx = i; }
    waves[idx].t = 0;
    waves[idx].k = clamp(f.beatStrength || 0.6, 0.2, 1);
    sinceWave = 0;
  }
  for (const w of waves) if (w.t < 1) w.t = Math.min(1, w.t + dt / WAVE_LIFE);

  paintLive(f, active);
  if (active || !settled()) schedule();
  else paintRest();
}

/* ---------- жизненный цикл ---------- */
function onState() {
  const p = P();
  if (p.currentId !== lastId) {
    lastId = p.currentId;
    signal.reset();
    for (const w of waves) { w.t = 1; w.k = 0; }
  }
  const aud = audible();
  if (aud !== lastAudible) {
    lastAudible = aud;
    if (!aud) {
      signal.reset();
      console.log('[Spectrum] звук выключен (mute/громкость 0) — точка засыпает');
    }
  }
  kick();
}

function onVisibility() { if (document.hidden) stop(); else kick(); }
function onPerf() {
  waveCap = perf.getTier() === 'high' ? WAVES : 2;
  kick();
}

export function init() {
  if (started) return;
  started = true;
  ensureStyles();
  signal = createPulseSignal();
  waveCap = perf.getTier() === 'high' ? WAVES : 2;
  try { clock.init(); } catch (e) { console.warn('[Spectrum] clock.init', e && e.message); }

  observer = new MutationObserver(records => {
    for (const r of records) {
      if (r.addedNodes.length || r.removedNodes.length) { collectSoon(); return; }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });

  unSub = store.subscribe(['player', 'settings'], onState,
    s => [s.player.playing, s.player.currentId, s.player.volume, s.player.muted, s.settings.pulseGain]);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('onyx:perf', onPerf);
  try { reduce.addEventListener?.('change', kick); } catch (_) { /* noop */ }

  lastId = P().currentId;
  lastAudible = audible();
  collect();
  kick();
  console.log('[Spectrum] точка v2: слои в максимальном размере (без апскейла), эффект внутри габарита');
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
  window.removeEventListener('onyx:perf', onPerf);
  try { reduce.removeEventListener?.('change', kick); } catch (_) { /* noop */ }
  for (const el of nodes.keys()) { try { el.classList.remove('is-live'); } catch (_) { /* noop */ } }
  nodes.clear();
  if (signal) signal.reset();
  for (const w of waves) { w.t = 1; w.k = 0; }
  time = 0; sinceWave = 99;
}

// TODO: Future Enhancement — цвет точки из доминанты обложки трека.
export default { init, destroy, refresh, release, eqMarkup, mountInto, bars };