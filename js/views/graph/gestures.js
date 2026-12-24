// js/views/graph/gestures.js
/* ============================================================
ONYX · ОСТРОВА СВЯЗЕЙ · ЖЕСТЫ.
Выделено из graphView.js по образцу miniPlayer/swipe.js и
player/coverTilt.js: самостоятельная механика ввода, не знающая
ни про Store, ни про данные карты.

· фон — панорама, узел — перетаскивание (после порога 6px);
· два пальца — pinch-zoom к середине + панорама серединой;
· тап без движения — выбор узла / снятие выбора по фону;
· двойной тап — навести камеру; колесо — зум к курсору;
· hover без жеста — подсветка соседей и тултип.
Захват указателя и снятие слушателей обязательны в destroy.
============================================================ */
import { clamp } from '../../utils/helpers.js';

export function createGestures({
  canvas, stage, engine,
  onSelect = () => {},
  onHover = () => {},
  onTooltip = () => {},
  onZoomChange = () => {},
  onDirty = () => {},
} = {}) {
  if (!canvas || !engine) {
    console.warn('[GraphGestures] canvas/engine не переданы — жесты не подключены');
    return { destroy() {} };
  }

  const pointers = new Map();
  let gesture = null;
  let hoverId = null;

  const local = e => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onDown = e => {
    const p = local(e);
    pointers.set(e.pointerId, p);
    try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      gesture = {
        mode: 'pinch',
        pinchD: Math.hypot(a.x - b.x, a.y - b.y),
        pinchMid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
      engine.dragEnd();
      onTooltip(null);
      return;
    }
    const n = engine.pick(p.x, p.y);
    gesture = {
      mode: n ? 'node' : 'pan', id: n ? n.id : null,
      x0: p.x, y0: p.y, lx: p.x, ly: p.y, moved: false, t0: performance.now(),
    };
    if (stage) stage.classList.toggle('is-panning', !n);
    onTooltip(null);
  };

  const onMove = e => {
    const p = local(e);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);

    if (gesture && gesture.mode === 'pinch' && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (gesture.pinchD > 0) engine.zoomAt(mid.x, mid.y, d / gesture.pinchD);
      engine.panBy(mid.x - gesture.pinchMid.x, mid.y - gesture.pinchMid.y);
      gesture.pinchD = d; gesture.pinchMid = mid;
      onZoomChange(); onDirty();
      return;
    }

    if (gesture && pointers.has(e.pointerId)) {
      const dx = p.x - gesture.lx, dy = p.y - gesture.ly;
      if (Math.hypot(p.x - gesture.x0, p.y - gesture.y0) > 6) gesture.moved = true;
      if (gesture.mode === 'node' && gesture.moved) engine.dragTo(gesture.id, p.x, p.y);
      else if (gesture.mode === 'pan') engine.panBy(dx, dy);
      gesture.lx = p.x; gesture.ly = p.y;
      onDirty();
      return;
    }

    const n = engine.pick(p.x, p.y);
    const id = n ? n.id : null;
    if (id !== hoverId) {
      hoverId = id;
      onHover(id);
      canvas.style.cursor = n ? 'pointer' : '';
      onDirty();
    }
    onTooltip(n, p.x, p.y);
  };

  const onUp = e => {
    pointers.delete(e.pointerId);
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) { /* noop */ }
    if (stage) stage.classList.remove('is-panning');
    if (!gesture) return;
    if (gesture.mode === 'pinch') { if (pointers.size < 2) gesture = null; return; }
    const g = gesture;
    gesture = null;
    engine.dragEnd();
    if (!g.moved && performance.now() - g.t0 < 600) {
      const p = local(e);
      const n = engine.pick(p.x, p.y);
      onSelect(n ? n.id : null);
    }
    onDirty();
  };

  const onWheel = e => {
    e.preventDefault();
    const p = local(e);
    engine.zoomAt(p.x, p.y, Math.exp(-clamp(e.deltaY, -240, 240) * 0.0016));
    onZoomChange(); onDirty();
  };

  const onDbl = e => {
    const p = local(e);
    const n = engine.pick(p.x, p.y);
    if (!n) return;
    onSelect(n.id);
    engine.focusNode(n.id);
    onZoomChange(); onDirty();
  };

  const onLeave = () => {
    hoverId = null;
    onHover(null);
    onTooltip(null);
    onDirty();
  };

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('dblclick', onDbl);

  return {
    destroy() {
      pointers.clear();
      gesture = null;
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('dblclick', onDbl);
      canvas.style.cursor = '';
      if (stage) stage.classList.remove('is-panning');
    },
  };
}

export default { createGestures };