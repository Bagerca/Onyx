// js/components/holoCard.js
/* ============================================================
ONYX · Holographic Card — голографическая карточка обложки.
НОВОЕ (идея: Becod «Holographic Card», канон pokemon-cards-css).
ЗАМЕНЯЕТ player/coverTilt.js на экране плеера: ОДИН владелец
transform внешнего .pv-cover-wrap (двух писателей нет).
Углы в прежних пределах tilt (≤6°/≤8°, scale 1.012, perspective
900px) — safe-зона контурного пульса (--pv-safe) не тронута.

СЛОИ (внутри .pv-cover, клипуются его радиусом бесплатно):
· .onyx-holo-foil    фольга: спектр ВЫВОДИТСЯ из --accent трека
                     (color-mix в holo.css) — «в тон цвета трека»,
                     при смене акцента/темы перекрашивается сам;
· .onyx-holo-glare   блик, следует за указателем;
· .onyx-holo-sparkle искры: процедурная SVG-текстура (паттерн
                     grain из base.css), маска — радиал у пальца.
Кожа — css/components/holo.css. Видимость гейтит .is-loaded
(ставит coverPlaceholder) — без обложки эффекта нет.

ГЕЙТЫ: [data-perf="low"] и prefers-reduced-motion выключают
эффект полностью (класс .holo-off + CSS-страховка): остаётся
ровная обложка. Реакция на смену тира/режима — живьём
(onyx:perf, matchMedia change, MutationObserver data-perf).

ДРАЙВЕР: pointer-события passive (вертикальный скролл с обложки
жив; тач тоже ведёт карточку, отпускание возвращает в покой).
Один rAF-батч на кадр: замер rect → экспоненциальное сглаживание
→ мемо-запись CSS-переменных (--holo-x/y/a/o на хосте) и
transform на wrap. В покое цикл остановлен — ноль холостых
кадров; will-change только под классом .is-live.

Контракт: createHoloCard({ host, wrap }) → { destroy() }.
destroy снимает слушатели/наблюдатели/rAF, слои, классы,
инлайн-переменные и transform. URL/Store/качество картинки
модуль не знает — это территория player/cover.js.
TODO: Future Enhancement — гироскоп (DeviceOrientation) как
второй источник наклона на телефоне; интенсивность из настроек.
============================================================ */

import perf from '../utils/perf.js';

const MAX_RX = 6;        // deg — прежний предел coverTilt
const MAX_RY = 8;        // deg
const SCALE = 1.012;
const EASE_TAU = 0.09;   // сглаживание指针 (сек)
const EPS = 0.002;

const NOOP = { destroy() {} };

export function createHoloCard({ host, wrap } = {}) {
  if (!host || !wrap) {
    console.warn('[HoloCard] host/wrap не переданы — голография не смонтирована');
    return NOOP;
  }

  let alive = true;
  let raf = 0;
  let lastTs = 0;
  let pointerActive = false;
  const target = { x: 0.5, y: 0.5, a: 0 };
  const cur = { x: 0.5, y: 0.5, a: 0 };
  const lastW = { x: -1, y: -1, a: -1, o: -1, t: '' };

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const enabled = () => alive && !reduce.matches && !perf.isLow();

  /* ---------- слои ---------- */
  const layers = [];
  function ensureLayers() {
    for (const cls of ['onyx-holo-foil', 'onyx-holo-glare', 'onyx-holo-sparkle']) {
      let el = host.querySelector('.' + cls);
      if (!el) {
        el = document.createElement('i');
        el.className = cls;
        el.setAttribute('aria-hidden', 'true');
        host.appendChild(el);
      }
      layers.push(el);
    }
    host.classList.add('onyx-holo');
    wrap.classList.add('onyx-holo-wrap');
  }

  function setLive(on) {
    if (wrap.classList.contains('is-live') === on) return;
    wrap.classList.toggle('is-live', on);
  }

  /* ---------- запись кадра (мемо: без изменений — ноль DOM) ---------- */
  function writeVars() {
    const x = cur.x, y = cur.y, a = cur.a;
    const o = a * (0.45 + 0.55 * Math.min(1, Math.hypot(x - 0.5, y - 0.5) * 2));
    if (Math.abs(x - lastW.x) > EPS) { lastW.x = x; host.style.setProperty('--holo-x', x.toFixed(4)); }
    if (Math.abs(y - lastW.y) > EPS) { lastW.y = y; host.style.setProperty('--holo-y', y.toFixed(4)); }
    if (Math.abs(a - lastW.a) > EPS) { lastW.a = a; host.style.setProperty('--holo-a', a.toFixed(4)); }
    if (Math.abs(o - lastW.o) > EPS) { lastW.o = o; host.style.setProperty('--holo-o', o.toFixed(4)); }
    let t = '';
    if (a > EPS) {
      const rx = (-(y - 0.5) * MAX_RX * a).toFixed(2);
      const ry = ((x - 0.5) * MAX_RY * a).toFixed(2);
      const sc = (1 + (SCALE - 1) * a).toFixed(4);
      t = 'perspective(900px) rotateX(' + rx + 'deg) rotateY(' + ry + 'deg) scale(' + sc + ')';
    }
    if (t !== lastW.t) { lastW.t = t; wrap.style.transform = t; }
  }

  function resetPose() {
    target.x = 0.5; target.y = 0.5; target.a = 0;
    cur.x = 0.5; cur.y = 0.5; cur.a = 0;
    lastW.x = lastW.y = lastW.a = lastW.o = -1;
    lastW.t = '';
    host.style.removeProperty('--holo-x');
    host.style.removeProperty('--holo-y');
    host.style.removeProperty('--holo-a');
    host.style.removeProperty('--holo-o');
    wrap.style.transform = '';
    setLive(false);
  }

  /* ---------- цикл: живёт только пока есть движение ---------- */
  function schedule() {
    if (!alive || raf || !enabled()) return;
    raf = requestAnimationFrame(frame);
  }

  function frame(ts) {
    raf = 0;
    if (!alive) return;
    if (!enabled()) { applyGate(); return; }
    const dt = lastTs ? Math.min(0.1, (ts - lastTs) / 1000) : 1 / 60;
    lastTs = ts;
    const k = 1 - Math.exp(-dt / EASE_TAU);
    cur.x += (target.x - cur.x) * k;
    cur.y += (target.y - cur.y) * k;
    cur.a += (target.a - cur.a) * k;
    const settled =
      Math.abs(target.x - cur.x) < EPS &&
      Math.abs(target.y - cur.y) < EPS &&
      Math.abs(target.a - cur.a) < EPS;
    if (settled) { cur.x = target.x; cur.y = target.y; cur.a = target.a; }
    writeVars();
    setLive(pointerActive || !settled);
    if (!settled || pointerActive) {
      raf = requestAnimationFrame(frame);
    } else {
      lastTs = 0;
      setLive(false);   // покой: ноль кадров, will-change снят
    }
  }

  /* ---------- указатель (passive: скролл не трогаем) ---------- */
  const onMove = e => {
    if (!enabled()) return;
    if (e.isPrimary === false) return;
    const r = wrap.getBoundingClientRect();
    if (!r.width || !r.height) return;
    target.x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    target.y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    target.a = 1;
    pointerActive = true;
    schedule();
  };
  const onOut = () => {
    if (!pointerActive && target.a === 0) return;
    pointerActive = false;
    target.x = 0.5; target.y = 0.5; target.a = 0;
    schedule();
  };

  wrap.addEventListener('pointermove', onMove, { passive: true });
  wrap.addEventListener('pointerdown', onMove, { passive: true });
  wrap.addEventListener('pointerup', onOut, { passive: true });
  wrap.addEventListener('pointercancel', onOut, { passive: true });
  wrap.addEventListener('pointerleave', onOut, { passive: true });

  /* ---------- гейты тира и reduced-motion ---------- */
  function applyGate() {
    const off = !enabled();
    host.classList.toggle('holo-off', off);
    if (off) {
      pointerActive = false;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      lastTs = 0;
      resetPose();
    }
  }
  const onGate = () => applyGate();
  window.addEventListener('onyx:perf', onGate);
  try { reduce.addEventListener?.('change', onGate); } catch (_) { /* noop */ }

  let mo = null;
  try {
    mo = new MutationObserver(onGate);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-perf'] });
  } catch (e) { console.warn('[HoloCard] observer:', e && e.message); }

  ensureLayers();
  applyGate();
  console.log('[HoloCard] голография смонтирована (фольга в тон акцента трека; заменяет coverTilt)');

  return {
    destroy() {
      if (!alive) return;
      alive = false;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      wrap.removeEventListener('pointermove', onMove);
      wrap.removeEventListener('pointerdown', onMove);
      wrap.removeEventListener('pointerup', onOut);
      wrap.removeEventListener('pointercancel', onOut);
      wrap.removeEventListener('pointerleave', onOut);
      window.removeEventListener('onyx:perf', onGate);
      try { reduce.removeEventListener?.('change', onGate); } catch (_) { /* noop */ }
      if (mo) { try { mo.disconnect(); } catch (_) { /* noop */ } mo = null; }
      for (const el of layers) { try { el.remove(); } catch (_) { /* noop */ } }
      layers.length = 0;
      host.classList.remove('onyx-holo', 'holo-off');
      host.style.removeProperty('--holo-x');
      host.style.removeProperty('--holo-y');
      host.style.removeProperty('--holo-a');
      host.style.removeProperty('--holo-o');
      wrap.classList.remove('onyx-holo-wrap', 'is-live');
      wrap.style.transform = '';
      console.log('[HoloCard] размонтирован, ресурсы освобождены');
    },
  };
}

export default { createHoloCard };