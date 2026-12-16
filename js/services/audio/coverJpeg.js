// js/services/audio/coverJpeg.js
/* ============================================================
ONYX · Нормализация обложки: любой формат → настоящий JPEG.
Альфа — на белую подложку (не чёрную). Используется ТОЛЬКО
для режима replace; keep обложку не трогает вообще.
Плюс сборка FLAC PICTURE block для OGG/Opus (vorbiscomment).
УНИФИКАЦИЯ: makeCanvas/canvasToBlob/decode → utils/image.js,
bytesToB64 → utils/bytes.js (реэкспорт для совместимости API).
============================================================ */
import { makeCanvas, canvasToBlob, decodeImage } from '../../utils/image.js';
import { bytesToB64 } from '../../utils/bytes.js';

/**
 * blob → { blob(JPEG), bytes, width, height }.
 * Бросает Error, если декодирование невозможно — вызывающий ОБЯЗАН
 * спросить пользователя, а не молча терять обложку.
 */
export async function toJpeg(blob, maxSide = 1400, quality = 0.92) {
  if (!blob || !blob.size) throw new Error('coverEmpty');
  const src = await decodeImage(blob);
  const sw = src.width || src.naturalWidth, sh = src.height || src.naturalHeight;
  if (!sw || !sh) throw new Error('coverNoDims');
  const k = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k));
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');
  // Белая подложка: PNG с альфой не превращается в чёрный квадрат.
  // Это пиксели изображения, не цвет UI — под токены тем не попадает.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(src, 0, 0, w, h);
  if (src.close) { try { src.close(); } catch (_) { /* noop */ } }
  const out = await canvasToBlob(canvas, 'image/jpeg', quality);
  if (!out || out.type !== 'image/jpeg' || !out.size) throw new Error('jpegEncodeFailed');
  const bytes = new Uint8Array(await out.arrayBuffer());
  console.log(`[CoverJpeg] ${sw}x${sh} → ${w}x${h}, ${out.size} Б`);
  return { blob: out, bytes, width: w, height: h };
}

/** FLAC PICTURE block (type 3 = front cover) → base64 для METADATA_BLOCK_PICTURE. */
export function flacPictureB64(jpegBytes, width, height) {
  const mime = 'image/jpeg';
  const headLen = 32 + mime.length;
  const buf = new Uint8Array(headLen + jpegBytes.length);
  const dv = new DataView(buf.buffer);
  let p = 0;
  dv.setUint32(p, 3); p += 4;                 // picture type: front cover
  dv.setUint32(p, mime.length); p += 4;
  for (let i = 0; i < mime.length; i++) buf[p++] = mime.charCodeAt(i);
  dv.setUint32(p, 0); p += 4;                 // description length = 0
  dv.setUint32(p, width); p += 4;
  dv.setUint32(p, height); p += 4;
  dv.setUint32(p, 24); p += 4;                // color depth
  dv.setUint32(p, 0); p += 4;                 // indexed colors = 0
  dv.setUint32(p, jpegBytes.length); p += 4;
  buf.set(jpegBytes, p);
  return bytesToB64(buf);
}

export { bytesToB64 };
// TODO: Future Enhancement — сохранение EXIF-ориентации при нормализации.
export default { toJpeg, flacPictureB64, bytesToB64 };