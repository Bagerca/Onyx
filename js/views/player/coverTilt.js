// js/views/player/coverTilt.js
/* ============================================================
ONYX · 3D-наклон обложки плеера (внешний .pv-cover-wrap).
Выделено из views/player/cover.js — самостоятельный жест, не
знающий ни про обложку, ни про Store, ни про качество картинки.
Правила прежние, ДОСЛОВНО:
· только настоящий курсор: pointerType === 'touch' игнорируется;
· reduced-motion (снимок на момент монтажа) и [data-perf="low"]
  выключают наклон;
· один rAF на кадр: событие кладётся в tiltEvent, замер rect и
  запись transform происходят в кадре (без layout thrashing);
· углы те же: rotateX ≤6°, rotateY ≤8°, scale 1.012, perspective 900px;
· уход курсора / destroy снимают transform и гасят rAF.
Наклон живёт на ВНЕШНЕМ wrap, пульс — на внутреннем .pv-cover-pulse:
transform'ы композируются, конфликта нет.
ИЗМЕНЕНО (партия U1b-3): локальный lowPerf() удалён — единая
проверка экономного тира utils/perf.isLow() (источник тот же:
html[data-perf], его же читают CSS-правила).
Контракт: createCoverTilt({wrap, enabled}) → { destroy() }.
============================================================ */
import perf from '../../utils/perf.js';

export function createCoverTilt({ wrap, enabled = true } = {}) {
  if (!wrap) {
    console.warn('[PlayerCover] tilt: wrap не передан — наклон не подключён');
    return { destroy() {} };
  }
  let alive = true;
  let raf = 0;
  let pending = null;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function apply() {
    raf = 0;
    const e = pending;
    pending = null;
    if (!alive || !e || reduce || perf.isLow() || e.pointerType === 'touch') return;
    const r = wrap.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    wrap.style.transform =
      'perspective(900px) rotateX(' + (-y * 6).toFixed(2) + 'deg) rotateY(' + (x * 8).toFixed(2) + 'deg) scale(1.012)';
  }
  const onMove = e => {
    if (!alive || reduce || perf.isLow() || e.pointerType === 'touch') return;
    pending = e;
    if (!raf) raf = requestAnimationFrame(apply);
  };
  const onLeave = () => {
    pending = null;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    wrap.style.transform = '';
  };
  if (enabled) {
    wrap.addEventListener('pointermove', onMove, { passive: true });
    wrap.addEventListener('pointerleave', onLeave, { passive: true });
  }
  return {
    destroy() {
      alive = false;
      pending = null;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      wrap.removeEventListener('pointermove', onMove);
      wrap.removeEventListener('pointerleave', onLeave);
      wrap.style.transform = '';
    },
  };
}
export default { createCoverTilt };