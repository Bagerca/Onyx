// js/utils/helpers.js
/* ONYX · утилиты. Чистые функции, без состояния.
downscaleImage — квадратные превью для UI (центральный кроп + подложка).
coverToJpeg — приведение ЛЮБОЙ картинки (webp/png/avif/heic) к настоящему
JPEG для встраивания в аудиофайл: пропорции сохраняются, альфа на белом.
Это убирает декодирование картинок внутри FFmpeg.wasm (падало OOB). */
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
export function esc(s) {
return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export function hashId(str) {
let h = 5381;
for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
return 't' + h.toString(36);
}
export function fmtTime(sec) {
if (!Number.isFinite(sec) || sec <= 0) return '—:—';
const s = Math.floor(sec % 60), m = Math.floor(sec / 60) % 60, h = Math.floor(sec / 3600);
const mm = h ? String(m).padStart(2, '0') : String(m);
return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
}
export function fmtBytes(n) {
if (!Number.isFinite(n) || n <= 0) return '—';
const u = ['Б', 'КБ', 'МБ', 'ГБ']; let i = 0;
while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
return n.toFixed(i ? 1 : 0) + ' ' + u[i];
}
export function debounce(fn, ms) {
let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
export const collator = new Intl.Collator('ru', { sensitivity: 'base', numeric: true });
export const AUDIO_EXTS = ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus'];
export const extOf = name => (name.split('.').pop() || '').toLowerCase();
export const baseName = name => name.replace(/\.[^.]+$/, '');
export const isAudio = name => AUDIO_EXTS.includes(extOf(name));
export const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
export const capPlugin = name => (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins[name]) || null;
/* Загрузка внешней UMD-библиотеки: сначала локальный vendor (офлайн в APK), затем CDN. */
export function loadScript(urls, globalName) {
if (window[globalName]) return Promise.resolve(window[globalName]);
return new Promise((resolve, reject) => {
const tryNext = i => {
if (i >= urls.length) return reject(new Error(`Не удалось загрузить ${globalName}`));
const s = document.createElement('script');
s.src = urls[i];
s.onload = () => window[globalName] ? resolve(window[globalName]) : tryNext(i + 1);
s.onerror = () => { s.remove(); tryNext(i + 1); };
document.head.appendChild(s);
};
tryNext(0);
});
}
export function blobToDataURL(blob) {
return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
}
/* --- Ограничитель параллельных декодов изображений --- */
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
async function decodeBitmap(blob) {
if (window.createImageBitmap) {
try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
catch {
try { return await createImageBitmap(blob); }
catch (e2) { console.warn('[Helpers] createImageBitmap, пробую Image', e2 && e2.message); }
}
}
return await new Promise((res, rej) => {
const img = new Image(); const u = URL.createObjectURL(blob);
img.onload = () => { URL.revokeObjectURL(u); res(img); };
img.onerror = e => { URL.revokeObjectURL(u); rej(e); };
img.src = u;
});
}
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
bmp = await decodeBitmap(blob);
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
/* Проверка настоящих JPEG-сигнатур (файл может врать про MIME). */
async function isRealJpeg(blob) {
try {
const h = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
return h[0] === 0xFF && h[1] === 0xD8 && h[2] === 0xFF;
} catch { return false; }
}
/**
* Обложка для ВСТРАИВАНИЯ В ФАЙЛ: настоящий JPEG, пропорции сохранены,
* альфа залита белым, длинная сторона ≤ max. null → встроить нельзя.
* FFmpeg после этого идёт с -c:v copy: ни декода, ни энкода в wasm.
*/
export async function coverToJpeg(blob, max = 1200, quality = 0.92) {
if (!blob) return null;
await acquireDecode();
let bmp = null;
try {
bmp = await decodeBitmap(blob);
const w = bmp.width || bmp.naturalWidth, h = bmp.height || bmp.naturalHeight;
if (!w || !h) return null;
const k = Math.min(1, max / Math.max(w, h));
if (k >= 1 && await isRealJpeg(blob)) return blob;
const cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
const draw = cx => {
cx.fillStyle = '#FFFFFF';
cx.fillRect(0, 0, cw, ch);
cx.imageSmoothingEnabled = true;
cx.imageSmoothingQuality = 'high';
cx.drawImage(bmp, 0, 0, cw, ch);
};
if (typeof OffscreenCanvas !== 'undefined') {
try {
const oc = new OffscreenCanvas(cw, ch);
draw(oc.getContext('2d'));
const out = await oc.convertToBlob({ type: 'image/jpeg', quality });
if (out && out.size) return out;
} catch (e) { console.warn('[Helpers] coverToJpeg OffscreenCanvas', e && e.message); }
}
const c = document.createElement('canvas');
c.width = cw; c.height = ch;
draw(c.getContext('2d'));
return await new Promise(res => c.toBlob(b => res(b || null), 'image/jpeg', quality));
} catch (e) {
console.warn('[Helpers] coverToJpeg не удался', e);
return null;
} finally {
try { if (bmp && bmp.close) bmp.close(); } catch {}
releaseDecode();
}
}
/* Детерминированный RNG для генеративного контента */
export function mulberry32(seed) {
let a = seed >>> 0;
return () => {
a |= 0; a = (a + 0x6D2B79F5) | 0;
let t = Math.imul(a ^ (a >>> 15), 1 | a);
t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
}