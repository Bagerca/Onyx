// js/utils/backdrop/bake.js
/* ============================================================
ONYX · Запекание «стекла из обложки» (разовая операция).
Выделено из utils/backdrop.js (18 КБ, пять обязанностей в одном
файле). Здесь только пиксельная работа: гауссов blur делается
ОДИН раз через canvas ctx.filter, результат — JPEG ~160px
(~10 КБ). Per-frame фильтров у потребителей нет.
Двухпроходность сохранена ДОСЛОВНО:
· проход 1 — дешёвый даунскейл до промежуточного size*2;
· проход 2 — blur с полями pad, затем кроп центра (иначе гауссов
  «хвост» у краёв даёт тёмную кайму после JPEG);
· fallback 9-tap box blur для старых WebView без ctx.filter;
· прозрачные PNG сводятся JPEG-энкодером на чёрный — как тёмный
  плеер; поведение намеренно не менялось.
Модуль не знает ни про IndexedDB, ни про DOM-экраны.
============================================================ */
import { decodeImage, makeCanvas, canvasToBlob } from '../image.js';

export const BD_SIZE = 160;        // сторона запекаемой миниатюры
export const BD_BLUR = 10;         // sigma размытия на этапе запекания
export const BD_OVERSCAN = 1.3;    // кроп источника, чтобы кайма blur не попадала в кадр

let filterSupport = null;

function supportsFilter(ctx) {
  if (filterSupport !== null) return filterSupport;
  try {
    ctx.filter = 'blur(1px)';
    filterSupport = (ctx.filter === 'blur(1px)');
  } catch (_) { filterSupport = false; }
  try { ctx.filter = 'none'; } catch (_) { /* noop */ }
  console.log('[Backdrop] canvas ctx.filter поддерживается:', filterSupport);
  return filterSupport;
}

/**
 * Запекает размытие в саму картинку (~10–20 мс), результат кэшируется.
 * @param {Blob} blob — исходная обложка
 * @param {{size?: number, blur?: number}} opts
 * @returns {Promise<Blob>} JPEG-миниатюра с запечённым blur
 */
export async function bakeBackdrop(blob, opts = {}) {
  const size = Math.max(64, opts.size || BD_SIZE);
  const blur = Math.max(2, opts.blur ?? BD_BLUR);
  const t0 = performance.now();
  const src = await decodeImage(blob);
  try {
    const sw = src.width || src.naturalWidth || 1;
    const sh = src.height || src.naturalHeight || 1;

    /* Проход 1: дешёвый даунскейл до промежуточного (~size*2) */
    const mid = size * 2;
    const k = Math.min(1, mid / Math.max(sw, sh));
    const mw = Math.max(1, Math.round(sw * k));
    const mh = Math.max(1, Math.round(sh * k));
    const c1 = makeCanvas(mw, mh);
    const x1 = c1.getContext('2d');
    x1.imageSmoothingEnabled = true;
    x1.imageSmoothingQuality = 'high';
    x1.drawImage(src, 0, 0, mw, mh);

    /* Проход 2: blur с полями pad, затем кроп центра. */
    const pad = Math.ceil(blur * 3);
    const big = size + pad * 2;
    const c2 = makeCanvas(big, big);
    const x2 = c2.getContext('2d');
    x2.imageSmoothingEnabled = true;
    x2.imageSmoothingQuality = 'high';

    const side = Math.min(mw, mh) / BD_OVERSCAN;
    const sx = (mw - side) / 2;
    const sy = (mh - side) / 2;

    const canFilter = supportsFilter(x2);
    if (canFilter) {
      x2.filter = 'blur(' + blur + 'px) saturate(1.2)';
      x2.drawImage(c1, sx, sy, side, side, pad, pad, size, size);
      x2.filter = 'none';
    } else {
      /* Fallback для старых WebView без ctx.filter: 9-tap box blur. */
      console.warn('[Backdrop] ctx.filter недоступен — 9-tap box blur');
      const r = Math.max(2, Math.round(blur * 0.8));
      x2.globalAlpha = 1 / 9;
      for (const dx of [-r, 0, r]) {
        for (const dy of [-r, 0, r]) {
          x2.drawImage(c1, sx, sy, side, side, pad + dx, pad + dy, size, size);
        }
      }
      x2.globalAlpha = 1;
    }

    const c3 = makeCanvas(size, size);
    const x3 = c3.getContext('2d');
    x3.drawImage(c2, pad, pad, size, size, 0, 0, size, size);

    /* Прозрачные PNG JPEG-энкодер сведёт на чёрный — как тёмный плеер */
    const out = await canvasToBlob(c3, 'image/jpeg', 0.72);
    console.log('[Backdrop] запечён фон ' + size + 'px, blur=' + (canFilter ? blur : '9-tap') +
      ', ' + Math.round(performance.now() - t0) + 'мс, ' + out.size + ' Б');
    return out;
  } finally {
    if (typeof src.close === 'function') src.close();
  }
}

// TODO: Future Enhancement — запекание в OffscreenCanvas-воркере.
export default { bakeBackdrop, BD_SIZE, BD_BLUR, BD_OVERSCAN };