// js/components/coverPulse.js
/* ============================================================
ONYX · Контурный пульс обложки — ФАСАД + ОРКЕСТРАЦИЯ (v4.1).
Публичный контракт прежний: createCoverPulse({canvas, cover,
pulseEl}) → { refresh, destroy }. playerView.js не меняется.
ЧТО ИЗМЕНЕНО В v4:
1) ПОКАЧИВАНИЕ УБРАНО. В transform больше нет rotate(...) —
   только translate3d (микро-подъём) и scale (дыхание).
2) ГРОМКОСТЬ НОЛЬ = ВИЗУАЛ МОЛЧИТ. Нативный Visualizer снимает
   FFT до регулятора громкости, а visualizerService при тишине
   подставляет синтетическую сигнатуру — из-за этого дуги жили
   при volume=0 и при mute. Теперь активность = playing И
   !muted И volume>0.005; энергия дополнительно масштабируется
   громкостью (мягкий sqrt), поэтому убавление звука успокаивает
   танец, а ноль гасит его полностью: огибающие дотекают до
   покоя, canvas очищается, rAF засыпает. Подписка включает
   player.volume и player.muted — реакция мгновенная.
3) Вспышки на кончиках стали чаще и ярче (см. pulseSignal/motion/
   painter): отдельный быстрый канал flare + искровые штрихи.
НОВОЕ В v4.1 (адаптивная тема):
4) ПАЛИТРА ЧИТАЕТСЯ СО СКОУПА. readPalette берёт computed style
   с pulseEl, а не с корня документа: тема Onyx Adaptive ставит
   --accent/--accent-neon инлайном на .pv-root, и canvas обязан
   видеть именно их (иначе дуги оставались бы нейтральными при
   цветном CSS-канте). В Onyx Green скоупа нет — значения
   резолвятся те же, что у корня, поведение 1:1.
5) СОБЫТИЕ 'onyx:accent'. Смена цвета трека внутри той же темы
   не меняет data-theme/data-mode, поэтому MutationObserver её
   не ловит. utils/accentPalette.js шлёт window-событие после
   записи скоуп-переменных — пульс перечитывает палитру и
   перезапускает цикл. Слушатель снимается в destroy.
Разбиение по ответственности (как components/player/):
  services/pulseSignal.js       признаки: AGC, биты, огибающие, темп/фаза
  coverPulse/geometry.js        статические Path2D + аналитический кончик
  coverPulse/painter.js         canvas-проходы, палитра, качество
  coverPulse/motion.js          пружины и маппинг признаков в визуал
  utils/color.js                цвет токена → числа для canvas
Здесь только жизненный цикл: замер, rAF, DOM-записи, события.
Слои внутри .pv-cover-pulse (css/player-cover.css):
z1 обложка → z2 неоновый кант → z3 внешнее свечение → z4 canvas.
Гейты: settings.spectrum=false / [data-perf="low"] /
prefers-reduced-motion → статичный контур без rAF;
document.hidden → полная остановка.
ИЗМЕНЕНО (партия U1b-3): локальный lowTier() удалён — единая
проверка экономного тира utils/perf.isLow() (тот же dataset).
============================================================ */
import store from '../store.js';
import visualizer from '../services/visualizerService.js';
import * as clock from '../utils/playbackClock.js';
import perf from '../utils/perf.js';
import { clamp } from '../utils/helpers.js';
import { parseColor, lighten } from '../utils/color.js';
import { createPulseSignal } from '../services/pulseSignal.js';
import { buildContour } from './coverPulse/geometry.js';
import { createPainter } from './coverPulse/painter.js';
import { createChoreography } from './coverPulse/motion.js';

const BARS = 5;
const DPR_CAP = 2;
const MAX_MEASURE_TRIES = 90;
const SILENT_VOLUME = 0.005;
const GAIN = { calm: 0.55, normal: 1, strong: 1.7 };
const NOOP = { refresh() {}, destroy() {} };

export function createCoverPulse({ canvas, cover, pulseEl }) {
  if (!canvas || !cover || !pulseEl) {
    console.warn('[CoverPulse] canvas/cover/pulseEl не переданы — модуль не смонтирован');
    return NOOP;
  }
  if (typeof Path2D !== 'function') {
    console.warn('[CoverPulse] Path2D недоступен в этом WebView — пульс отключён');
    return NOOP;
  }
  let ctx = null;
  try { ctx = canvas.getContext('2d', { alpha: true }); }
  catch (e) { console.warn('[CoverPulse] canvas 2d недоступен:', e && e.message); }
  if (!ctx) {
    console.warn('[CoverPulse] контекст не получен — обложка живёт как раньше');
    return NOOP;
  }
  /* Кант и свечение: находим в разметке или создаём сами. */
  const owned = [];
  function ensureNode(sel, cls) {
    let el = pulseEl.querySelector(sel);
    if (!el) {
      el = document.createElement('i');
      el.className = cls;
      el.setAttribute('aria-hidden', 'true');
      pulseEl.appendChild(el);
      owned.push(el);
      console.log('[CoverPulse] узел создан на месте (разметка без него):', cls);
    }
    return el;
  }
  const rimEl = ensureNode('[data-pulse-rim]', 'pv-pulse-rim');
  const glowEl = ensureNode('[data-pulse-glow]', 'pv-pulse-glow');
  try { clock.init(); } catch (e) { console.warn('[CoverPulse] clock.init', e && e.message); }
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const signal = createPulseSignal();
  const painter = createPainter(ctx);
  const choreo = createChoreography({ maxWaves: 4 });
  let alive = true;
  let raf = 0, lastTs = 0, measureTries = 0, sized = false;
  let lastId = null, lastAudible = null;
  let lastScale = -1, lastLift = -99, lastGlow = -1, lastRim = -1;
  let liveClass = false;
  const P = () => store.get().player;
  const S = () => store.get().settings;
  const gain = () => GAIN[S().pulseGain] || 1;
  const liveAllowed = () => !reduce.matches && !perf.isLow() && S().spectrum !== false;

  /* ---------- слышимость: источник правды — Store ---------- */
  function volumeOf() {
    const p = P();
    return clamp(Number(p.volume ?? 1), 0, 1);
  }
  function audible() {
    const p = P();
    return !p.muted && volumeOf() > SILENT_VOLUME;
  }
  /** Мягкий масштаб энергии от громкости: тише звук — спокойнее танец. */
  function audioGain() {
    if (!audible()) return 0;
    return 0.35 + 0.65 * Math.sqrt(volumeOf());
  }

  /* ---------- палитра из токенов (со СКОУПА экрана) ---------- */
  function readPalette() {
    const light = document.documentElement.dataset.mode === 'light';
    /* Адаптивная тема пишет --accent/-neon инлайном на .pv-root.
       getComputedStyle(pulseEl) резолвит их по наследованию; без
       скоупа (Onyx Green) приходят те же значения, что у корня. */
    let cs = null;
    try { cs = getComputedStyle(pulseEl); } catch (_) { cs = null; }
    const read = (name, fb) => {
      const v = cs ? cs.getPropertyValue(name).trim() : '';
      return v || fb;
    };
    const accent = parseColor(read('--accent', '#39FF14'), { r: 57, g: 255, b: 20 });
    const neon = parseColor(read('--accent-neon', '#39FF14'), accent);
    painter.setPalette(light
      ? { bloom: accent, core: accent, hot: lighten(accent, 0.18), additive: false, boost: 1.35 }
      : { bloom: accent, core: neon, hot: lighten(neon, 0.75), additive: true, boost: 1 });
  }
  function applyQuality() {
    const tier = perf.getTier();
    painter.setQuality({ bloom: tier === 'high', waves: true });
    choreo.setWaveCap(tier === 'high' ? 4 : 2);
  }

  /* ---------- замер (без трансформов: offset/client не зависят от scale) ---------- */
  function measure() {
    const w = cover.offsetWidth, h = cover.offsetHeight;
    const outW = canvas.clientWidth, outH = canvas.clientHeight;
    if (!w || !h || !outW || !outH) { sized = false; return false; }
    const dpr = Math.min(DPR_CAP, window.devicePixelRatio || 1);
    let r = 0, coreW = 2.5;
    try {
      r = parseFloat(getComputedStyle(cover).borderTopLeftRadius) || 0;
      coreW = parseFloat(getComputedStyle(pulseEl).getPropertyValue('--pv-pulse-w')) || 2.5;
    } catch (_) { /* fallback-значения уже заданы */ }
    painter.resize(canvas, outW, outH, dpr);
    painter.setContour(buildContour({
      w, h, r,
      ox: (outW - w) / 2,
      oy: (outH - h) / 2,
    }), coreW);
    sized = true;
    measureTries = 0;
    return true;
  }

  /* ---------- DOM: только transform/opacity, только при изменении ---------- */
  function setLive(on) {
    if (on === liveClass) return;
    liveClass = on;
    pulseEl.classList.toggle('is-live', on);
  }
  function writeDom(s) {
    if (Math.abs(s.scale - lastScale) > 0.0004 || Math.abs(s.lift - lastLift) > 0.02) {
      lastScale = s.scale; lastLift = s.lift;
      /* Покачивания (rotate) больше нет — только подъём и дыхание. */
      pulseEl.style.transform =
        'translate3d(0,' + (-s.lift).toFixed(2) + 'px,0) scale(' + s.scale.toFixed(4) + ')';
    }
    if (Math.abs(s.glow - lastGlow) > 0.006) { lastGlow = s.glow; glowEl.style.opacity = s.glow.toFixed(3); }
    if (Math.abs(s.rim - lastRim) > 0.006) { lastRim = s.rim; rimEl.style.opacity = s.rim.toFixed(3); }
    setLive(true);
  }
  function resetDom() {
    if (lastScale !== 1 || lastLift !== 0) {
      lastScale = 1; lastLift = 0;
      pulseEl.style.transform = '';
    }
    if (lastGlow !== 0) { lastGlow = 0; glowEl.style.opacity = '0'; }
    if (lastRim !== 0) { lastRim = 0; rimEl.style.opacity = '0'; }
    setLive(false);
  }

  /* ---------- драйвер ---------- */
  function clockPos() {
    try { if (typeof clock.position === 'function') return clock.position() || 0; }
    catch (_) { /* часы ещё не подняты */ }
    return P().position || 0;
  }
  function schedule() { if (!raf && alive) raf = requestAnimationFrame(frame); }
  function stop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } lastTs = 0; }
  function kick() { stop(); schedule(); }
  function enterStatic() {
    stop();
    signal.reset();
    choreo.reset();
    resetDom();
    if (!sized) measure();
    painter.drawStatic();
    if (sized) { rimEl.style.opacity = '0.14'; lastRim = 0.14; }
  }
  function frame(ts) {
    raf = 0;
    if (!alive || document.hidden) return;
    if (!sized && !measure()) {
      if (measureTries++ < MAX_MEASURE_TRIES) schedule();
      return;                                  // ResizeObserver добьёт позже
    }
    if (!liveAllowed()) { enterStatic(); return; }
    const dt = lastTs ? clamp((ts - lastTs) / 1000, 0.001, 0.1) : 1 / 60;
    lastTs = ts;
    const p = P();
    /* Играет И слышно: при mute / нулевой громкости визуал молчит. */
    const active = !!p.playing && !!p.currentId && audible();
    const aGain = audioGain();
    if (!active && choreo.atRest()) {
      signal.reset();
      resetDom();
      painter.clear();
      return;                                  // покой: ноль холостых кадров
    }
    let bands = null;
    if (active) {
      try { bands = visualizer.bands(p.currentId, clockPos(), BARS); }
      catch (_) { bands = null; }
    }
    const f = signal.push(bands, dt, active, aGain);
    const s = choreo.step(dt, f, gain(), active);
    if (!active && choreo.atRest()) {
      choreo.reset();
      resetDom();
      painter.clear();
      return;
    }
    painter.draw(s);
    writeDom(s);
    schedule();
  }

  /* ---------- события ---------- */
  function onState() {
    const p = P();
    if (p.currentId !== lastId) {
      lastId = p.currentId;
      signal.reset();
      choreo.reset();
    }
    const aud = audible();
    if (aud !== lastAudible) {
      lastAudible = aud;
      if (!aud) {
        /* Ушли в тишину: история детектора обнуляется, огибающие
           дотекут до покоя в frame() и цикл остановится. */
        signal.reset();
        console.log('[CoverPulse] звук выключен (mute/громкость 0) — визуализация гаснет');
      } else {
        console.log('[CoverPulse] звук вернулся — визуализация возобновлена');
      }
    }
    kick();
  }
  const onVisibility = () => { if (document.hidden) stop(); else kick(); };
  const onPerf = () => { applyQuality(); kick(); };
  const onLayout = () => { measure(); kick(); };
  const onReduce = () => kick();
  const onTheme = () => { readPalette(); kick(); };
  const un = store.subscribe(['player', 'settings'], onState,
    s => [s.player.playing, s.player.currentId, s.player.volume, s.player.muted,
      s.settings.spectrum, s.settings.pulseGain]);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('onyx:perf', onPerf);
  window.addEventListener('onyx:density', onLayout);
  window.addEventListener('resize', onLayout);
  /* Смена акцента трека внутри той же темы (адаптивная тема). */
  window.addEventListener('onyx:accent', onTheme);
  try { reduce.addEventListener?.('change', onReduce); } catch (_) { /* noop */ }
  let ro = null, mo = null;
  try {
    if ('ResizeObserver' in window) { ro = new ResizeObserver(onLayout); ro.observe(cover); }
  } catch (e) { console.warn('[CoverPulse] ResizeObserver', e && e.message); }
  try {
    mo = new MutationObserver(onTheme);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode', 'data-theme'] });
  } catch (e) { console.warn('[CoverPulse] MutationObserver', e && e.message); }
  readPalette();
  applyQuality();
  measure();
  lastId = P().currentId;
  lastAudible = audible();
  kick();
  console.log('[CoverPulse] v4.1: палитра со скоупа экрана, гейт по громкости, частые вспышки на кончиках');
  // TODO: Future Enhancement — многоцветная палитра дуг из 2–3 доминант обложки.
  return {
    refresh: kick,
    destroy() {
      alive = false;
      stop();
      un();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('onyx:perf', onPerf);
      window.removeEventListener('onyx:density', onLayout);
      window.removeEventListener('resize', onLayout);
      window.removeEventListener('onyx:accent', onTheme);
      try { reduce.removeEventListener?.('change', onReduce); } catch (_) { /* noop */ }
      if (ro) { try { ro.disconnect(); } catch (_) { /* noop */ } ro = null; }
      if (mo) { try { mo.disconnect(); } catch (_) { /* noop */ } mo = null; }
      resetDom();
      pulseEl.style.transform = '';
      pulseEl.classList.remove('is-live');
      glowEl.style.opacity = '';
      rimEl.style.opacity = '';
      for (const el of owned) { try { el.remove(); } catch (_) { /* noop */ } }
      owned.length = 0;
      painter.clear();
      painter.setContour(null);
      signal.reset();
      choreo.reset();
      console.log('[CoverPulse] размонтирован, ресурсы освобождены');
    },
  };
}
export default { createCoverPulse };