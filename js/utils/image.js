// js/utils/image.js
/* ============================================================
ONYX · Единый декод изображений и canvas-хелперы.
Раньше три копии: coverJpeg.decode/makeCanvas/canvasToBlob,
backdrop.decode/makeCanvas/canvasToBlob, helpers.decodeBitmap.
Теперь один источник. Поведение сохранено:
· createImageBitmap (опционально с orientation) → fallback <img>;
· OffscreenCanvas → fallback <canvas>;
· convertToBlob → fallback toBlob.
Потребители мигрируют партиями; helpers уже на этом модуле.
============================================================ */

/** Canvas нужного размера: OffscreenCanvas, если доступен. */
export function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') {
    try { return new OffscreenCanvas(w, h); } catch (_) { /* fallthrough */ }
  }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

/** canvas → Blob единым контрактом (Offscreen и обычный). */
export async function canvasToBlob(canvas, type, quality) {
  if (typeof canvas.convertToBlob === 'function') {
    return canvas.convertToBlob({ type, quality });
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('toBlob failed'))), type, quality);
  });
}

/**
 * Декод изображения: createImageBitmap → <img>.
 * opts.orientation — попытка учесть EXIF-ориентацию ('from-image');
 * при отказе пробуем обычный createImageBitmap, затем <img>.
 * objectURL отзывается в finally — утечек нет.
 */
export async function decodeImage(blob, { orientation = null } = {}) {
  if (typeof createImageBitmap === 'function') {
    if (orientation) {
      try { return await createImageBitmap(blob, { imageOrientation: orientation }); }
      catch (_) { /* не поддержано — пробуем без опций */ }
    }
    try { return await createImageBitmap(blob); }
    catch (e) { console.warn('[Image] createImageBitmap не смог, пробую <img>', e && e.message); }
  }
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('image decode failed'));
      im.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

// TODO: Future Enhancement — decode с resizeWidth/resizeHeight для дешёвого даунскейла.
export default { makeCanvas, canvasToBlob, decodeImage };