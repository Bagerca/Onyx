// js/utils/helpers.js
/* ONYX · утилиты. Чистые функции, без состояния.
downscaleImage — квадратные превью для UI (центральный кроп + подложка).
Декод изображений делегирован utils/image.js (единый источник).
coverToJpeg УДАЛЁН: мёртвый дубль coverJpeg.toJpeg (никто не звал).
trackExt / ensureExt / listEquals / paintRange — вместо копий.
IMAGE_EXTS / isImage / imageMime — картинки-аватары в папке музыки;
copyText — единый clipboard с fallback для WebView.
fmtTimeFine — время с десятыми (0:12.4 / 1:05:03.7) для точной
подгонки границ обрезки.
ФИКС «ФАЙЛ НЕ ВИДНО В ПАПКЕ»: имена из загрузок содержат невидимый
мусор — ZERO WIDTH SPACE (U+200B), ZWNJ/ZWJ, BOM, word-joiner,
мягкий перенос, NBSP, хвостовые пробелы и точки, полноширинные
символы (｜ U+FF5C, ．ｍ４ａ). Прежний extOf брал последний сегмент
как есть: '.m4a​' → 'm4a​' → НЕ аудио → файл молча пропускался
сканом. Рескан не помогал, помогало только переименование.
Теперь:
· normalizeFileName — NFKC + вырезание форматирующих невидимок +
  схлопывание пробелов + срез хвостовых точек;
· extOf/isAudio/isImage/imageMime работают по НОРМАЛИЗОВАННОМУ имени
  (само имя файла и путь НЕ меняются — только классификация);
· audioExtFromMime — второй, независимый от имени путь опознания
  (file.type / SAF mime): '.m4a' вообще без расширения больше не
  приговор;
· AUDIO_EXTS дополнен m4b/mp4/oga — те же контейнеры, что уже
  играют, ничего экзотического.
RegExp для \p{Cf} строится через new RegExp в try/catch: на старом
WebView без Unicode property escapes модуль не падает на парсинге.
*/
import { decodeImage } from './image.js';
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
/** Время с десятыми: точная подгонка границ фрагмента (0:12.4). */
export function fmtTimeFine(sec) {
const v = Math.max(0, Number(sec) || 0);
const h = Math.floor(v / 3600);
const m = Math.floor(v / 60) % 60;
const s = Math.floor(v % 60);
const d = Math.floor((v - Math.floor(v)) * 10);
const mm = h ? String(m).padStart(2, '0') : String(m);
return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0') + '.' + d;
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
export const AUDIO_EXTS = ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'm4b', 'mp4', 'oga'];
export const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'];
/* Невидимые форматирующие символы: ZWSP/ZWNJ/ZWJ, BOM, word-joiner,
мягкий перенос, bidi-маркеры. \s в JS уже покрывает NBSP и прочие
Unicode-пробелы, поэтому отдельный класс для них не нужен. */
let INVISIBLE_RE;
try { INVISIBLE_RE = new RegExp('[\\p{Cf}\\p{Zl}\\p{Zp}]', 'gu'); }
catch (_) { INVISIBLE_RE = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g; }
/**
* Имя ДЛЯ КЛАССИФИКАЦИИ (не для записи на диск!).
* NFKC сводит полноширинные формы к обычным, невидимки вырезаются,
* пробелы схлопываются, хвостовые точки срезаются.
*/
export function normalizeFileName(name) {
let s = String(name ?? '');
try { s = s.normalize('NFKC'); } catch (_) { /* старый движок — без NFKC */ }
s = s.replace(INVISIBLE_RE, '');
s = s.replace(/\s+/g, ' ').trim();
s = s.replace(/\.+$/, '');
return s;
}
export const extOf = name => (normalizeFileName(name).split('.').pop() || '').toLowerCase();
export const baseName = name => name.replace(/\.[^.]+$/, '');
export const isAudio = name => AUDIO_EXTS.includes(extOf(name));
export const isImage = name => IMAGE_EXTS.includes(extOf(name));
/** MIME картинки по расширению (loader.mimeFor знает только аудио). */
export function imageMime(name) {
return {
jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
webp: 'image/webp', bmp: 'image/bmp', gif: 'image/gif',
}[extOf(name)] || 'image/jpeg';
}
/* Второй путь опознания аудио — по MIME, независимо от имени.
null = не аудио (или контейнер, который мы не умеем играть). */
const AUDIO_MIME = {
'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mpeg3': 'mp3',
'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/vnd.wave': 'wav',
'audio/ogg': 'ogg', 'audio/oga': 'ogg', 'application/ogg': 'ogg',
'audio/opus': 'opus',
'audio/flac': 'flac', 'audio/x-flac': 'flac',
'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/aac': 'aac', 'audio/aacp': 'aac',
'audio/mp4a-latm': 'm4a',
};
export function audioExtFromMime(mime) {
const m = String(mime || '').toLowerCase().split(';')[0].trim();
return AUDIO_MIME[m] || null;
}
/** Расширение трека: поле ext → из имени (≤5 символов) → 'mp3'. */
export function trackExt(track) {
const fromName = extOf((track && track.name) || '');
const guess = fromName && fromName.length <= 5 ? fromName : '';
return String((track && track.ext) || guess || 'mp3').toLowerCase();
}
/** Гарантирует расширение у имени файла (регистронезависимо). */
export function ensureExt(name, ext) {
const clean = String(name || '').trim() || 'track';
const e = String(ext || 'mp3').toLowerCase();
return clean.toLowerCase().endsWith('.' + e) ? clean : clean + '.' + e;
}
/** Сравнение списков имён без учёта регистра. */
export function listEquals(a, b) {
const x = a || [], y = b || [];
if (x.length !== y.length) return false;
return x.every((v, i) => String(v).toLowerCase() === String(y[i]).toLowerCase());
}
/** Заполнение range-слайдера через --p (единый источник). */
export function paintRange(input, pct) {
if (!input) return;
input.style.setProperty('--p', clamp(pct, 0, 100) + '%');
}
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
/** Clipboard: async API → execCommand fallback (WebView без secure context). */
export async function copyText(text) {
const s = String(text ?? '');
if (!s) return false;
try {
if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(s); return true; }
} catch (e) { console.warn('[Clipboard] API отказал, пробую fallback:', e && e.message); }
try {
const ta = document.createElement('textarea');
ta.value = s;
ta.setAttribute('readonly', '');
ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
document.body.appendChild(ta);
ta.select();
ta.setSelectionRange(0, s.length);
const ok = document.execCommand('copy');
ta.remove();
return !!ok;
} catch (e) {
console.warn('[Clipboard] fallback отказал:', e && e.message);
return false;
}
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