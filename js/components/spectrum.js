// js/components/spectrum.js
/* ============================================================
ONYX · ЕДИНЫЙ индикатор играющего трека — ФАСАД + ДРАЙВЕР.
ИЗМЕНЕНО (рефакторинг, партия D): файл держал инжект CSS,
разметку, реестр узлов, покраску и rAF в одном месте. Теперь:
  spectrum/styles.js   версионируемый критикал (гейт .is-live)
  spectrum/nodes.js    MARKUP + реестр (collect/prepare/eligible)
  spectrum/painter.js  DOM-писатели (scale ≤1, мемо, !important)
Здесь остались: признаки (pulseSignal), кольцевая модель,
rAF-драйвер, слышимость, подписки и публичный контракт.
КОНТРАКТ НЕ ИЗМЕНИЛСЯ: eqMarkup / mountInto / release / refresh /
bars / init / destroy — trackCard, trackList и плеер не правятся.
ФИКС «КАЧЕСТВО ПАДАЕТ» (сохранён): слои рисовались в размере
ядра и раздувались scale(3.2) — GPU растягивал готовую текстуру,
рамка 1px становилась мылом. Теперь каждый слой свёрстан в СВОЁМ
МАКСИМАЛЬНОМ размере и анимируется scale СТРОГО ВНИЗ (0.26…1.0).
Кольцо — мягкая радиальная полоса-градиент, а не border.
ФИКС «ОБРЕЗАЕТСЯ НА ГРАНИЦАХ» (сохранён): эффект целиком внутри
квадрата --pulse-dot, скролл-контейнеру нечего резать.
ТРИГГЕРЫ: бас-огибающая → размер ядра и яркость ореола; удар
(onset) → расходящееся кольцо, сила = сила удара; общий уровень
→ радиус ореола; фаза темпа (PLL) → микро-дыхание между ударами;
слышимость (playing && !muted && volume>0) → при нуле громкости
индикатор честно засыпает.
Производительность: только transform/opacity, один rAF на всё
приложение, dt-сглаживание, запись только при реальном изменении.
will-change включается классом .is-live и снимается в покое.
Тиры: high — 3 кольца, mid — 2, low/reduced-motion — статика.
ИЗМЕНЕНО (партия U1b-3): локальный lowTier() удалён — единая
проверка экономного тира utils/perf.isLow() (тот же dataset).
============================================================ */
import store from '../store.js';
import visualizer from '../services/visualizerService.js';
import * as clock from '../utils/playbackClock.js';
import perf from '../utils/perf.js';
import { createPulseSignal } from '../services/pulseSignal.js';
import { ensureStyles } from './spectrum/styles.js';
import * as registry from './spectrum/nodes.js';
import { createPainter } from './spectrum/painter.js';

const BARS = 5;                  // число анализируемых полос (контракт прежний)
const WAVES = 3;                 // кольцевых слотов на индикатор
const WAVE_LIFE = 0.62;          // секунд жизни кольца
const WAVE_GAP = 0.11;           // минимальный интервал между кольцами
const SILENT_VOLUME = 0.005;
const GAIN = { calm: 0.55, normal: 1, strong: 1.7 };
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
let started = false, raf = 0, lastTs = 0, collectRaf = 0;
let observer = null, unSub = null;
let signal = null;
let waveCap = WAVES;
let lastId = null, lastAudible = null;
let time = 0, sinceWave = 99;
const waves = [];                // общее состояние колец: { t, k }
for (let i = 0; i < WAVES; i++) waves.push({ t: 1, k: 0 });
/* Покраска: зависимости инъектируются, актуальная карта берётся
   через registry.all() на каждом кадре (collect её переприсваивает). */
const painter = createPainter({
  registry,
  waves,
  getWaveCap: () => waveCap,
  getGain: () => gain(),
  getTime: () => time,
});
const P = () => store.get().player;
const S = () => store.get().settings;
const gain = () => GAIN[S().pulseGain] || 1;
const motionOk = () => !reduce.matches && !perf.isLow();

/* ---------- слышимость ---------- */
function volumeOf() { return clamp(Number(P().volume ?? 1), 0, 1); }
function audible() { return !P().muted && volumeOf() > SILENT_VOLUME; }
function audioGain() {
  if (!audible()) return 0;
  return 0.35 + 0.65 * Math.sqrt(volumeOf());
}

/* ---------- публичная разметка и нормализация ---------- */
/** Разметка индикатора для строки списка/коллекции/очереди. */
export function eqMarkup(playing) {
  ensureStarted();
  return '<span class="eq onyx-eq" data-onyx-eq data-playing="' + (playing ? 1 : 0) +
    '" aria-hidden="true">' + registry.MARKUP + '</span>';
}
/** Подключает уже существующий контейнер (оверлей на обложке плеера). */
export function mountInto(el) {
  if (!el || el.nodeType !== 1) return null;
  ensureStarted();
  if (el.querySelector('canvas, svg, img, video')) {
    console.warn('[Spectrum] контейнер со сложным контентом — не трогаю');
    return null;
  }
  if (!el.querySelector('.pd-core')) el.innerHTML = registry.MARKUP;
  el.setAttribute('data-onyx-eq', '');
  collectSoon();
  return el;
}
/** Немедленно исключает контейнер из драйвера (размонтирование экрана). */
export function release(el) {
  registry.drop(el);
  if (!registry.size()) stop();
}
export function refresh() { collectSoon(); kick(); }
export function bars() { return BARS; }

/* ---------- сбор узлов ---------- */
function collect() {
  collectRaf = 0;
  registry.collect(WAVES);
  if (registry.size()) kick(); else stop();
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
  if (!started || !registry.size() || document.hidden) return;
  const p = P();
  const active = !!p.playing && !!p.currentId && audible();
  if (!motionOk()) { painter.paintStatic(active); return; }
  const dt = lastTs ? clamp((ts - lastTs) / 1000, 0.001, 0.1) : 1 / 60;
  lastTs = ts;
  time += dt;
  sinceWave += dt;
  if (!active && settled()) { painter.paintRest(); return; }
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
  painter.paintLive(f, active);
  if (active || !settled()) schedule();
  else painter.paintRest();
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
  registry.clearLive();
  registry.clear();
  if (signal) signal.reset();
  for (const w of waves) { w.t = 1; w.k = 0; }
  time = 0; sinceWave = 99;
}
// TODO: Future Enhancement — цвет точки из доминанты обложки трека.
export default { init, destroy, refresh, release, eqMarkup, mountInto, bars };