// js/components/coverPulse/geometry.js
/* ============================================================
ONYX · Геометрия контура обложки.
Два СТАТИЧЕСКИХ Path2D (точные arc, не полилиния-хорда):
правый и левый обход скруглённого прямоугольника, оба стартуют
из середины нижней кромки. Раскрытие дуги делает Skia через
setLineDash — per-frame аллокаций путей нет, углы идеальные.
Кончик ищется аналитически по пяти сегментам правой половины;
левый — точное зеркало, отдельно считать не нужно.
Чистый модуль: знает только про размеры и Path2D.
============================================================ */

const HALF_PI = Math.PI / 2;

/**
 * @param {{w:number,h:number,r:number,ox:number,oy:number}} box
 * @returns {{right:Path2D,left:Path2D,full:Path2D,halfLen:number,segments:Array,cx:number}}
 */
export function buildContour({ w, h, r, ox, oy }) {
  const x0 = ox, x1 = ox + w, y0 = oy, y1 = oy + h;
  const cx = x0 + w / 2;
  const rad = Math.max(0, Math.min(r, Math.min(w, h) / 2));

  const right = new Path2D();
  right.moveTo(cx, y1);
  right.lineTo(x1 - rad, y1);
  if (rad > 0) right.arc(x1 - rad, y1 - rad, rad, HALF_PI, 0, true);
  right.lineTo(x1, y0 + rad);
  if (rad > 0) right.arc(x1 - rad, y0 + rad, rad, 0, -HALF_PI, true);
  right.lineTo(cx, y0);

  const left = new Path2D();
  left.moveTo(cx, y1);
  left.lineTo(x0 + rad, y1);
  if (rad > 0) left.arc(x0 + rad, y1 - rad, rad, HALF_PI, Math.PI, false);
  left.lineTo(x0, y0 + rad);
  if (rad > 0) left.arc(x0 + rad, y0 + rad, rad, Math.PI, Math.PI * 1.5, false);
  left.lineTo(cx, y0);

  const full = new Path2D();
  full.addPath(right);
  full.addPath(left);

  const halfLen = w + h - 4 * rad + Math.PI * rad;

  const segments = [
    { line: true, ax: cx, ay: y1, bx: x1 - rad, by: y1, len: w / 2 - rad },
    { line: false, cx: x1 - rad, cy: y1 - rad, r: rad, a0: HALF_PI, a1: 0, len: Math.PI * rad / 2 },
    { line: true, ax: x1, ay: y1 - rad, bx: x1, by: y0 + rad, len: h - 2 * rad },
    { line: false, cx: x1 - rad, cy: y0 + rad, r: rad, a0: 0, a1: -HALF_PI, len: Math.PI * rad / 2 },
    { line: true, ax: x1 - rad, ay: y0, bx: cx, by: y0, len: w / 2 - rad },
  ];

  return { right, left, full, halfLen, segments, cx };
}

/** Точка на ПРАВОМ обходе на расстоянии len от старта (низ-центр). */
export function tipAt(contour, len) {
  const segs = contour.segments;
  let acc = 0;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (len <= acc + s.len || i === segs.length - 1) {
      const t = s.len > 0 ? Math.max(0, Math.min(1, (len - acc) / s.len)) : 0;
      if (s.line) return [s.ax + (s.bx - s.ax) * t, s.ay + (s.by - s.ay) * t];
      const a = s.a0 + (s.a1 - s.a0) * t;
      return [s.cx + s.r * Math.cos(a), s.cy + s.r * Math.sin(a)];
    }
    acc += s.len;
  }
  return [contour.cx, 0];
}

/** Левый кончик — зеркало правого вокруг вертикальной оси. */
export function mirrorTip(contour, tip) {
  return [2 * contour.cx - tip[0], tip[1]];
}

export default { buildContour, tipAt, mirrorTip };