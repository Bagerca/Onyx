/* ONYX · утилиты. Чистые функции, без состояния.
ОПТИМИЗАЦИЯ: downscaleImage ограничен по параллелизму (не более 2
одновременных декодов) и кодирует через OffscreenCanvas.convertToBlob,
когда он доступен — JPEG-энкод не блокирует main thread. */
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
    try { return await createImageBitmap(blob); } catch (e) { console.warn('[Helpers] createImageBitmap, пробую Image', e && e.message); }
  }
  return await new Promise((res, rej) => {
    const img = new Image(); const u = URL.createObjectURL(blob);
    img.onload = () => { URL.revokeObjectURL(u); res(img); };
    img.onerror = e => { URL.revokeObjectURL(u); rej(e); };
    img.src = u;
  });
}

/* Даунскейл обложки. max=300 — карточки, max=48 — pre-baked фон плеера. */
export async function downscaleImage(blob, max = 300) {
  await acquireDecode();
  let bmp = null;
  try {
    bmp = await decodeBitmap(blob);
    const w = bmp.width || bmp.naturalWidth, h = bmp.height || bmp.naturalHeight;
    if (!w || !h) return blob;
    const k = Math.min(1, max / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));

    if (k >= 1 && blob.type === 'image/jpeg') return blob;

    if (typeof OffscreenCanvas !== 'undefined') {
      try {
        const oc = new OffscreenCanvas(cw, ch);
        const cx = oc.getContext('2d');
        cx.imageSmoothingQuality = 'medium';
        cx.drawImage(bmp, 0, 0, cw, ch);
        return await oc.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
      } catch (e) { console.warn('[Helpers] OffscreenCanvas, fallback на canvas', e && e.message); }
    }

    const c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    const cx = c.getContext('2d');
    cx.imageSmoothingQuality = 'medium';
    cx.drawImage(bmp, 0, 0, cw, ch);
    return await new Promise(res => c.toBlob(b => res(b || blob), 'image/jpeg', 0.85));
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