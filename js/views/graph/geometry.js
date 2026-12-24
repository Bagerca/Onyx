// js/views/graph/geometry.js
/* ============================================================
ONYX · ОСТРОВА СВЯЗЕЙ · ГЕОМЕТРИЯ (чистые функции).
Выделено из graph/engine.js по образцу coverPulse/geometry.js:
выпуклая оболочка, сглаженный контур острова, монограмма узла.
Ничего не импортирует, состояния не держит — проверяемо отдельно.
============================================================ */

/** Выпуклая оболочка (Эндрю, monotone chain). */
export function hull(points) {
  if (points.length < 3) return points.slice();
  const pts = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

/**
 * Контур острова: точки раздвигаются от центроида на радиус узла
 * и запас, оболочка сглаживается квадратиками через середины.
 * Для 1–2 узлов — круг вокруг центроида (честный «островок»).
 */
export function islandPath(ctx, nodes, cx, cy, pad, TAU) {
  ctx.beginPath();
  if (nodes.length < 3) {
    let r = pad;
    for (const n of nodes) r = Math.max(r, Math.hypot(n.x - cx, n.y - cy) + n.r + pad);
    ctx.arc(cx, cy, r, 0, TAU);
    return;
  }
  const expanded = nodes.map(n => {
    const dx = n.x - cx, dy = n.y - cy;
    const d = Math.max(1, Math.hypot(dx, dy));
    const k = (d + n.r + pad) / d;
    return { x: cx + dx * k, y: cy + dy * k };
  });
  const h = hull(expanded);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  let m = mid(h[h.length - 1], h[0]);
  ctx.moveTo(m.x, m.y);
  for (let i = 0; i < h.length; i++) {
    const p = h[i], nx = h[(i + 1) % h.length];
    m = mid(p, nx);
    ctx.quadraticCurveTo(p.x, p.y, m.x, m.y);
  }
  ctx.closePath();
}

/** Монограмма узла без аватара: первые буквы двух слов. */
export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const a = parts[0][0] || '';
  const b = parts.length > 1 ? (parts[1][0] || '') : '';
  return (a + b).toUpperCase();
}

export default { hull, islandPath, initials };