// js/utils/image.js
/* ============================================================
ONYX · Единый декод изображений, canvas-хелперы и даунскейл.
Раньше три копии: coverJpeg.decode/makeCanvas/canvasToBlob,
backdrop.decode/makeCanvas/canvasToBlob, helpers.decodeBitmap.
Теперь один источник. Поведение сохранено:
· createImageBitmap (опционально с orientation) → fallback <img>;
· OffscreenCanvas → fallback <canvas>;
· convertToBlob → fallback toBlob.
ИЗМЕНЕНО (рефакторинг, партия A): из utils/helpers.js переехал
downscaleImage ВМЕСТЕ с семафором параллельных декодов (2 слота),
coverBackdrop и paintSquare — квадратные превью для UI (центральный
кроп + подложка). Семафор остаётся МОДУЛЬНЫМ СИНГЛТОНОМ: ES-модуль
один на приложение, параллелизм не вырос. helpers.js реэкспортирует
downscaleImage — потребители (coverCache/blobs, tagWriter,
collections/covers, artistAvatarService, saveFlow редактора) не
менялись. Логи '[Helpers]' сохранены дословно (grep-совместимость).
ВАЖНО: даунскейл НЕ переведён на makeCanvas/canvasToBlob — у него
другой контракт отказа (toBlob → b || blob, а не reject), поведение
обязано остаться 1:1.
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

/* --- Ограничитель параллельных декодов изображений ---
   Перенесён из helpers.js дословно: не более двух декодов
   одновременно, остальные ждут в очереди. Синглтон модуля. */
const DECODE_SLOTS = 2;
let decodeActive = 0;
const decodeWaiting = [];

function acquireDecode() {
  if (decodeActive < DECODE_SLOTS) { decodeActive++; return Promise.resolve(); }
  return new Promise(res => decodeWaiting.push(res));
}

function releaseDecode() {
  const next = decodeWaiting.shift();
  if (next) next(); else decodeActive = Math.max(0, decodeActive - 1);
}

/* Подложка кропа — цвет поверхности темы. Это ПИКСЕЛИ изображения
   (как белый фон coverJpeg), не палитра UI; fallback-литерал
   унаследован из helpers дословно. */
function coverBackdrop() {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--surface-2').trim();
    return v || '#1A1A1F';
  } catch { return '#1A1A1F'; }
}

function paintSquare(cx, bmp, sx, sy, side, out) {
  cx.fillStyle = coverBackdrop();
  cx.fillRect(0, 0, out, out);
  cx.imageSmoothingEnabled = true;
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(bmp, sx, sy, side, side, 0, 0, out, out);
}

/* Превью для UI: строго квадрат, центральный кроп, без альфы. */
export async function downscaleImage(blob, max = 300) {
  await acquireDecode();
  let bmp = null;
  try {
    bmp = await decodeImage(blob, { orientation: 'from-image' });
    const w = bmp.width || bmp.naturalWidth, h = bmp.height || bmp.naturalHeight;
    if (!w || !h) return blob;
    const side = Math.min(w, h);
    const sx = Math.floor((w - side) / 2), sy = Math.floor((h - side) / 2);
    const out = Math.max(1, Math.min(max, side));
    if (w === h && out === side && blob.type === 'image/jpeg') return blob;
    if (typeof OffscreenCanvas !== 'undefined') {
      try {
        const oc = new OffscreenCanvas(out, out);
        paintSquare(oc.getContext('2d'), bmp, sx, sy, side, out);
        return await oc.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
      } catch (e) { console.warn('[Helpers] OffscreenCanvas, fallback на canvas', e && e.message); }
    }
    const c = document.createElement('canvas');
    c.width = out; c.height = out;
    paintSquare(c.getContext('2d'), bmp, sx, sy, side, out);
    return await new Promise(res => c.toBlob(b => res(b || blob), 'image/jpeg', 0.88));
  } catch (e) {
    console.warn('[Helpers] downscale не удался, использую оригинал', e);
    return blob;
  } finally {
    try { if (bmp && bmp.close) bmp.close(); } catch {}
    releaseDecode();
  }
}

// TODO: Future Enhancement — decode с resizeWidth/resizeHeight для дешёвого даунскейла.
export default { makeCanvas, canvasToBlob, decodeImage, downscaleImage };