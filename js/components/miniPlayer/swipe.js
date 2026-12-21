// js/components/miniPlayer/swipe.js
/* ============================================================
ONYX · Свайп хотбара: жест, «взведение» и вылет.
Выделено из components/miniPlayer.js — здесь только ВИЗУАЛ жеста,
никаких знаний про плеер, Store и тосты.
Поведение перенесено 1:1:
· порог распознавания 10px по горизонтали и строго больше
вертикали; вертикальный жест отдаётся скроллу (drag = null);
· захват указателя включается только после порога — тап остаётся
тапом, click по кнопкам не съедается;
· прозрачность и --swipe едут за пальцем, .is-armed за порогом 35%
ширины, иконка меняется close → trash;
· отпускание: вылет за 35% ширины ИЛИ флик (>24px и >0.55 px/мс),
иначе мягкий возврат; после жеста 350мс гасится click;
· pointercancel никогда не выключает трек.
fling(dir) — визуальный вылет (190ms) и возврат стилей через
FLING_MS; возвращает Promise, чтобы оркестратор сделал снимок
состояния ДО вылета и выполнил доменное действие после него.
Контракт: createSwipeGesture({el, dismissIc, onDismiss})
→ { reset(), fling(dir), dragging, dismissing, suppressClick, destroy() }.
ИЗМЕНЕНО (партия U1b): локальный реестр таймеров (timers Set +
later) заменён ОБЩИМ utils/timers.js — паттерн жил пятью копиями.
Порядок «delete id → alive-гейт → try fn», лог '[MiniSwipe] timer'
и возврат id сохранены внутри createTimers; destroy гасит всё
одним clear().
============================================================ */
import { icon } from '../../utils/icons.js';
import { clamp } from '../../utils/helpers.js';
import { createTimers } from '../../utils/timers.js';

const DRAG_START_PX = 10;
const ARM_RATIO = 0.35;      // доля ширины: взведение / вылет
const SWIPE_RATIO = 0.4;     // доля ширины: полная сила --swipe
const FLICK_PX = 24;
const FLICK_V = 0.55;
const FLING_MS = 200;        // вылет до доменного действия
const SETTLE_MS = 210;       // возврат стилей после мягкого отката
const SUPPRESS_MS = 350;     // окно гашения click после жеста

const NOOP = {
  reset() {},
  fling() { return Promise.resolve(); },
  get dragging() { return false; },
  get dismissing() { return false; },
  get suppressClick() { return false; },
  destroy() {},
};

export function createSwipeGesture({ el, dismissIc = null, onDismiss = () => {} } = {}) {
  if (!el) {
    console.warn('[MiniSwipe] элемент не передан — жест не подключён');
    return NOOP;
  }
  let alive = true;
  let drag = null;
  let armed = false;
  let suppressing = false;
  let dismissing = false;

  /* Единый реестр таймеров: destroy гасит их, а не оставляет висеть. */
  const timers = createTimers({ label: 'MiniSwipe', isAlive: () => alive });
  const later = (fn, ms) => timers.later(fn, ms);

  function setArmed(on) {
    if (on === armed) return;
    armed = on;
    el.classList.toggle('is-armed', on);
    if (dismissIc) dismissIc.innerHTML = icon(on ? 'trash' : 'close');
  }
  function clearSwipe() {
    if (el.style.transform || el.style.opacity) { el.style.transform = ''; el.style.opacity = ''; }
    if (el.style.getPropertyValue('--swipe')) el.style.removeProperty('--swipe');
    el.classList.remove('is-armed');
    if (armed) {
      armed = false;
      if (dismissIc) dismissIc.innerHTML = icon('close');
    }
  }
  function reset() { clearSwipe(); el.classList.remove('is-dragging'); }

  /** Визуальный вылет; resolve — когда стили возвращены. */
  function fling(dir) {
    dismissing = true;
    return new Promise(resolve => {
      const w = el.offsetWidth || 320;
      el.style.setProperty('--swipe', '1');
      el.classList.add('is-armed');
      el.style.transition = 'transform 190ms var(--ease), opacity 190ms var(--ease)';
      requestAnimationFrame(() => {
        if (!alive) return;
        el.style.transform = `translate3d(${dir * (w + 80)}px,0,0)`;
        el.style.opacity = '0';
      });
      later(() => {
        el.style.transition = '';
        reset();
        dismissing = false;
        resolve();
      }, FLING_MS);
    });
  }

  /* ---------- жест ---------- */
  const onPointerDown = e => {
    if (!alive || dismissing || e.button !== 0) return;
    drag = {
      id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: performance.now(),
      dx: 0, dy: 0, w: el.offsetWidth || 320, active: false,
    };
  };
  const onPointerMove = e => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.dx = e.clientX - drag.x0;
    drag.dy = e.clientY - drag.y0;
    if (!drag.active) {
      const ax = Math.abs(drag.dx), ay = Math.abs(drag.dy);
      if (ax > DRAG_START_PX && ax > ay) {
        drag.active = true;
        el.classList.add('is-dragging');
        el.style.transition = 'none';
        try { el.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
      } else if (ay > DRAG_START_PX * 1.5 && ay >= ax) { drag = null; return; }
      else return;
    }
    const p = clamp(Math.abs(drag.dx) / (drag.w * SWIPE_RATIO), 0, 1);
    el.style.transform = `translate3d(${drag.dx}px,0,0)`;
    el.style.opacity = String(1 - p * 0.35);
    el.style.setProperty('--swipe', p.toFixed(3));
    setArmed(Math.abs(drag.dx) > drag.w * ARM_RATIO);
  };
  const endDrag = e => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    const wasActive = drag.active;
    const dx = drag.dx;
    const dt = Math.max(1, performance.now() - drag.t0);
    const v = dx / dt;
    const w = drag.w;
    const cancelled = e && e.type === 'pointercancel';
    drag = null;
    if (!wasActive) { reset(); return; }
    el.classList.remove('is-dragging');
    el.style.transition = 'transform 200ms var(--ease), opacity 200ms var(--ease)';
    const should = !cancelled && (Math.abs(dx) > w * ARM_RATIO || (Math.abs(dx) > FLICK_PX && Math.abs(v) > FLICK_V));
    if (should) {
      dismissing = true;
      try { onDismiss(dx >= 0 ? 1 : -1); }
      catch (err) {
        console.error('[MiniSwipe] onDismiss', err);
        dismissing = false;
        reset();
      }
    } else {
      clearSwipe();
      later(() => { el.style.transition = ''; }, SETTLE_MS);
    }
    suppressing = true;
    later(() => { suppressing = false; }, SUPPRESS_MS);
  };

  el.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  return {
    reset,
    fling,
    get dragging() { return !!drag; },
    get dismissing() { return dismissing; },
    get suppressClick() { return suppressing; },
    destroy() {
      alive = false;
      timers.clear();
      drag = null;
      dismissing = false;
      suppressing = false;
      el.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
      reset();
    },
  };
}
export default { createSwipeGesture };