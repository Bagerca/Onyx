// js/views/graph/camera.js
/* ============================================================
ONYX · ОСТРОВА СВЯЗЕЙ · КАМЕРА.
Выделено из graph/engine.js: только координаты и вьюпорт.
Мир центрирован в (0,0); экран = (мир − cam) * k + половина
кадра. zoomAt держит точку под курсором/пальцами, fit вписывает
все узлы с запасом, focus наводит на узел. Ничего не рисует.
============================================================ */
import { clamp } from '../../utils/helpers.js';

export const MIN_K = 0.22;
export const MAX_K = 2.6;

export function createCamera() {
  let W = 1, H = 1;
  const cam = { x: 0, y: 0, k: 0.9 };

  const toWorld = (sx, sy) => ({ x: (sx - W / 2) / cam.k + cam.x, y: (sy - H / 2) / cam.k + cam.y });
  const toScreen = (wx, wy) => ({ x: (wx - cam.x) * cam.k + W / 2, y: (wy - cam.y) * cam.k + H / 2 });

  function zoomAt(sx, sy, factor) {
    const w = toWorld(sx, sy);
    cam.k = clamp(cam.k * factor, MIN_K, MAX_K);
    cam.x = w.x - (sx - W / 2) / cam.k;
    cam.y = w.y - (sy - H / 2) / cam.k;
  }

  function fit(nodes) {
    if (!nodes.length) { cam.x = 0; cam.y = 0; cam.k = 0.9; return; }
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const n of nodes) {
      x0 = Math.min(x0, n.x - n.r); y0 = Math.min(y0, n.y - n.r);
      x1 = Math.max(x1, n.x + n.r); y1 = Math.max(y1, n.y + n.r);
    }
    const pad = 90;
    cam.x = (x0 + x1) / 2; cam.y = (y0 + y1) / 2;
    cam.k = clamp(Math.min(W / (x1 - x0 + pad), H / (y1 - y0 + pad)), MIN_K, 1.5);
  }

  return {
    resize(w, h) { W = Math.max(1, w); H = Math.max(1, h); },
    get width() { return W; },
    get height() { return H; },
    get x() { return cam.x; },
    get y() { return cam.y; },
    get k() { return cam.k; },
    get state() { return { x: cam.x, y: cam.y, k: cam.k }; },
    setZoom(k) { cam.k = clamp(k, MIN_K, MAX_K); },
    toWorld, toScreen, zoomAt, fit,
    panBy(dx, dy) { cam.x -= dx / cam.k; cam.y -= dy / cam.k; },
    focus(n) { if (!n) return; cam.x = n.x; cam.y = n.y; cam.k = Math.max(cam.k, 1.15); },
  };
}

export default { createCamera, MIN_K, MAX_K };