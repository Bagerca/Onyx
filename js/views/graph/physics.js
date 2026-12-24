// js/views/graph/physics.js
/* ============================================================
ONYX · ОСТРОВА СВЯЗЕЙ · ФИЗИКА.
Выделено из graph/engine.js: силы, коллизии, интеграция, alpha
и сид раскладки. Ни канвы, ни DOM — только числа в узлах.

Модель архипелага: отталкивание пар (срез по дистанции) +
пружины связей (сильные коллаборации короче) + гравитация к
центру + сплочённость острова к центроиду + мягкое расталкивание
центроидов. ALPHA затухает; когда карта улеглась, step не нужен.
reduced-motion гасит инерцию быстрее (карта садится почти сразу).
============================================================ */
import { clamp } from '../../utils/helpers.js';

const GOLDEN = 2.399963;
const CUT2 = 340 * 340;

export function createPhysics() {
  const P = { charge: 1400, linkDist: 92, gravity: 0.03 };
  let alpha = 1, paused = false, seed = 1;
  let reduce = false;
  try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  catch (_) { /* noop */ }

  function setParams(p) {
    if (p.charge != null) P.charge = p.charge;
    if (p.linkDist != null) P.linkDist = p.linkDist;
    if (p.gravity != null) P.gravity = p.gravity;
  }

  function reheat(v) { alpha = Math.max(alpha, clamp(v, 0, 1)); }

  function seedPos(n, islandOf) {
    const isl = islandOf.get(n.id) || 0;
    const a = isl * GOLDEN + (n.seed % 628) / 100;
    const R = 150 + 46 * Math.sqrt(isl + 1) + ((n.seed >>> 8) % 60);
    const jx = ((n.seed >>> 4) % 100) / 100 - 0.5;
    const jy = ((n.seed >>> 12) % 100) / 100 - 0.5;
    return { x: Math.cos(a) * R + jx * 90 + (seed % 7) * 6, y: Math.sin(a) * R + jy * 90 };
  }

  function seedPositions(nodes, islandOf) {
    for (const n of nodes) {
      const p = seedPos(n, islandOf);
      n.x = p.x; n.y = p.y; n.vx = 0; n.vy = 0; n.fx = null; n.fy = null;
    }
  }

  function reshuffle(nodes, islandOf) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    seedPositions(nodes, islandOf);
    reheat(1);
  }

  /** Один шаг. true — карта ещё движется. */
  function step(nodes, links, byId, islandOf) {
    if (paused || alpha < 0.003) return false;
    const a = alpha;
    alpha *= reduce ? 0.9 : 0.986;
    const n = nodes.length;

    /* Центроиды островов. */
    const cent = new Map();
    for (const nd of nodes) {
      const i = islandOf.get(nd.id) || 0;
      let c = cent.get(i);
      if (!c) { c = { x: 0, y: 0, n: 0, r: 0 }; cent.set(i, c); }
      c.x += nd.x; c.y += nd.y; c.n++; c.r = Math.max(c.r, nd.r);
    }
    for (const c of cent.values()) { c.x /= c.n; c.y /= c.n; c.r = Math.sqrt(c.n) * 26 + c.r; }

    /* Отталкивание + коллизии. */
    for (let i = 0; i < n; i++) {
      const A = nodes[i];
      for (let j = i + 1; j < n; j++) {
        const B = nodes[j];
        let dx = B.x - A.x, dy = B.y - A.y;
        let d2 = dx * dx + dy * dy;
        if (d2 > CUT2) continue;
        if (d2 < 0.01) { dx = ((A.seed % 7) - 3) * 0.1; dy = ((B.seed % 7) - 3) * 0.1; d2 = dx * dx + dy * dy + 0.01; }
        const d = Math.sqrt(d2);
        const f = (P.charge * a) / d2;
        const fx = dx / d * f, fy = dy / d * f;
        A.vx -= fx; A.vy -= fy; B.vx += fx; B.vy += fy;
        const min = A.r + B.r + 3;
        if (d < min) {
          const push = (min - d) * 0.32;
          const px = dx / d * push, py = dy / d * push;
          if (A.fx == null) { A.x -= px; A.y -= py; }
          if (B.fx == null) { B.x += px; B.y += py; }
        }
      }
    }

    /* Пружины связей. */
    for (const l of links) {
      const A = byId.get(l.source), B = byId.get(l.target);
      if (!A || !B) continue;
      const dx = B.x - A.x, dy = B.y - A.y;
      const d = Math.max(1, Math.hypot(dx, dy));
      const wn = clamp((l.vw || 1) / 6, 0, 1);
      const same = (islandOf.get(A.id) || 0) === (islandOf.get(B.id) || 0);
      const rest = P.linkDist * (1.3 - 0.5 * wn) * (same ? 1 : 1.9) + A.r + B.r;
      const f = (d - rest) * 0.028 * a * (0.5 + 0.5 * wn);
      const fx = dx / d * f, fy = dy / d * f;
      A.vx += fx; A.vy += fy; B.vx -= fx; B.vy -= fy;
    }

    /* Гравитация + сплочённость острова. */
    for (const nd of nodes) {
      nd.vx -= nd.x * P.gravity * a;
      nd.vy -= nd.y * P.gravity * a;
      const c = cent.get(islandOf.get(nd.id) || 0);
      if (c && c.n > 2) { nd.vx += (c.x - nd.x) * 0.006 * a; nd.vy += (c.y - nd.y) * 0.006 * a; }
    }

    /* Расталкивание центроидов: острова расходятся в архипелаг. */
    const cs = [...cent.entries()];
    for (let i = 0; i < cs.length; i++) {
      for (let j = i + 1; j < cs.length; j++) {
        const A = cs[i][1], B = cs[j][1];
        const dx = B.x - A.x, dy = B.y - A.y;
        const d = Math.max(1, Math.hypot(dx, dy));
        const min = A.r + B.r + 110;
        if (d >= min) continue;
        const f = (min - d) * 0.012 * a;
        const fx = dx / d * f, fy = dy / d * f;
        for (const nd of nodes) {
          const isl = islandOf.get(nd.id) || 0;
          if (isl === cs[i][0]) { nd.vx -= fx; nd.vy -= fy; }
          else if (isl === cs[j][0]) { nd.vx += fx; nd.vy += fy; }
        }
      }
    }

    /* Интеграция. */
    for (const nd of nodes) {
      if (nd.fx != null) { nd.x = nd.fx; nd.y = nd.fy; nd.vx = 0; nd.vy = 0; continue; }
      nd.vx *= 0.86; nd.vy *= 0.86;
      nd.x += clamp(nd.vx, -14, 14);
      nd.y += clamp(nd.vy, -14, 14);
    }
    return true;
  }

  return {
    setParams, reheat, step, seedPositions, reshuffle,
    get alpha() { return alpha; },
    get paused() { return paused; },
    set paused(v) { paused = !!v; if (!paused) reheat(0.3); },
  };
}

export default { createPhysics };