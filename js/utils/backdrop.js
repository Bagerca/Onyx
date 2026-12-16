// js/utils/backdrop.js
/* ============================================================
ONYX · Backdrop — ЕДИНЫЙ конвейер «стекло из обложки».
Потребители: плеер (views/player/backdrop.js), деталь альбома
и профиль исполнителя (через collectionService.backdropUrl),
tagService.backdropUrl. Своего запекания/кэша у них больше нет.
1) ЗАПЕКАНИЕ: гауссов blur делается ОДИН раз (canvas ctx.filter),
   результат — JPEG ~160px (~10 КБ), кэш IndexedDB (ключ bd2:).
2) resolveBackdrop({key, load}) — общий резолвер:
   память → IndexedDB → load() (Blob-исходник) → bake → кэш.
   Отказ запекания → сырой objectURL с prebaked:false (вызывающий
   вешает .is-raw blur). Дедуп параллельных запросов по ключу.
3) dominantColor(url) — доминанта обложки для ауры (плеер/альбом).
4) RUNTIME: критические структурные правила инлайном + флаг
   data-onyx-screen="player" (полоса справа у корня документа).
5) QA: window.__ONYX_GLASS__.diagnose().
============================================================ */
import db from './db.js';
import { decodeImage, makeCanvas, canvasToBlob } from './image.js';
export const BD_CACHE_PREFIX = 'bd2:';
const BD_SIZE = 160;        // сторона запекаемой миниатюры
const BD_BLUR = 10;         // sigma размытия на этапе запекания
const BD_OVERSCAN = 1.3;    // кроп источника, чтобы кайма blur не попадала в кадр
const URL_CACHE_CAP = 24;   // сколько blob-URL фонов держим в памяти
/* coverKey -> { url, prebaked } */
const bdUrls = new Map();
/* coverKey -> Promise (дедупликация параллельных запросов) */
const bdPending = new Map();
let runtimeReady = false;
/* Критический минимум: корень документа + скроллбары экрана плеера.
Дублирует структурную часть css/player-glass.css намеренно —
работает даже если файл стилей не попал в сборку. Цветов нет. */
const CRITICAL_CSS = [
'html{margin:0;padding:0;overflow-x:hidden;scrollbar-width:none;-ms-overflow-style:none;scrollbar-gutter:auto;background:var(--bg)}',
'html::-webkit-scrollbar{width:0!important;height:0!important;display:none!important;background:transparent!important}',
'body{margin:0;padding:0;scrollbar-width:none;-ms-overflow-style:none;scrollbar-gutter:auto;background:var(--bg)}',
'body::-webkit-scrollbar{width:0!important;height:0!important;display:none!important;background:transparent!important}',
'#app,.app,.app-shell,.shell,#root{max-width:100%;box-sizing:border-box}',
'[data-onyx-screen="player"],[data-onyx-screen="player"] body,[data-onyx-screen="player"] *{scrollbar-width:none!important;-ms-overflow-style:none!important;scrollbar-gutter:auto!important}',
'[data-onyx-screen="player"]::-webkit-scrollbar,[data-onyx-screen="player"] body::-webkit-scrollbar,[data-onyx-screen="player"] *::-webkit-scrollbar{width:0!important;height:0!important;display:none!important;background:transparent!important}'
].join('\n');
/* ---------- runtime: стили + флаг экрана ---------- */
function isPlayerScreen() {
if (document.querySelector('.player-view')) return true;
const h = location.hash || '';
return /^#\/(track|player)(\/|\?|$)/.test(h);
}
function syncScreenFlag() {
const root = document.documentElement;
const on = isPlayerScreen();
const cur = root.getAttribute('data-onyx-screen');
if (on && cur !== 'player') {
root.setAttribute('data-onyx-screen', 'player');
verifyCoverage();
} else if (!on && cur === 'player') {
root.removeAttribute('data-onyx-screen');
}
}
/* Два кадра: первый — монтирование вью, второй — после лэйаута. */
function scheduleSync() {
requestAnimationFrame(() => {
syncScreenFlag();
requestAnimationFrame(syncScreenFlag);
});
}
/* Покрытие: слой фона обязан доходить до правого края вьюпорта,
а видимая картинка — закрывать сам слой (иначе кромка видна). */
function verifyCoverage() {
requestAnimationFrame(() => {
try {
const bd = document.querySelector('.pv-bg');
if (!bd) return;
const vw = document.documentElement.clientWidth;
const r = bd.getBoundingClientRect();
const gap = vw - Math.round(r.right);
if (gap > 2) {
console.warn('[Backdrop] фон не доходит до правого края на ' + gap +
'px — запусти window.__ONYX_GLASS__.diagnose()');
return;
}
const img = bd.querySelector('img.is-visible');
if (img) {
const ir = img.getBoundingClientRect();
const uncovered = Math.max(Math.round(ir.left - r.left), Math.round(r.right - ir.right));
if (uncovered > 2) {
console.warn('[Backdrop] картинка фона не покрывает слой на ' + uncovered +
'px (max-width/transform?) — window.__ONYX_GLASS__.diagnose()');
return;
}
}
console.log('[Backdrop] фон перекрывает вьюпорт полностью, полосы нет');
} catch (e) {
console.warn('[Backdrop] проверка покрытия:', e && e.message);
}
});
}
/** Инжект критических правил, подключение glass-слоя, слушатели роутера. */
export function ensureGlassStyles() {
if (runtimeReady) return;
runtimeReady = true;
try {
if (!document.getElementById('onyx-glass-critical')) {
const style = document.createElement('style');
style.id = 'onyx-glass-critical';
style.textContent = CRITICAL_CSS;
document.head.appendChild(style);
}
if (!document.getElementById('onyx-player-glass')) {
const link = document.createElement('link');
link.id = 'onyx-player-glass';
link.rel = 'stylesheet';
link.href = 'css/player-glass.css';
link.onerror = () => console.warn('[Backdrop] css/player-glass.css не загружен — работает инлайн-критикал');
document.head.appendChild(link);
}
window.addEventListener('onyx:route', scheduleSync);
window.addEventListener('hashchange', scheduleSync);
window.addEventListener('resize', scheduleSync);
scheduleSync();
console.log('[Backdrop] glass-runtime запущен (критикал + флаг экрана)');
} catch (e) {
runtimeReady = false;
console.warn('[Backdrop] не удалось запустить glass-runtime:', e && e.message);
}
}
/* ---------- запекание ---------- */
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
* Запекает размытие в саму картинку. Разовая операция (~10–20 мс),
* результат кэшируется — per-frame фильтров нет.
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
/* Проход 2: blur с полями pad, затем кроп центра — иначе гауссов
«хвост» у краёв даёт тёмную кайму после JPEG. */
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
/* ---------- общий резолвер ---------- */
function finish(key, url, prebaked) {
const res = { url, prebaked };
if (key) {
bdUrls.set(key, res);
if (bdUrls.size > URL_CACHE_CAP) {
const first = bdUrls.keys().next().value;
const old = bdUrls.get(first);
if (old && old.url) { try { URL.revokeObjectURL(old.url); } catch (_) { /* noop */ } }
bdUrls.delete(first);
}
}
return res;
}
/**
* ЕДИНАЯ точка получения фона: память → IndexedDB(bd2:) → load() → bake.
* @param {{key: string|null, load: () => Promise<Blob|null>}} o
*   key  — coverKey источника (кэш и дедуп); null = без кэша.
*   load — достаёт Blob-исходник, если кэша нет.
* @returns {Promise<{url: string, prebaked: boolean}|null>}
*/
export async function resolveBackdrop({ key = null, load }) {
ensureGlassStyles();
if (key && bdUrls.has(key)) return bdUrls.get(key);
if (key && bdPending.has(key)) return bdPending.get(key);
const job = (async () => {
try {
if (key) {
try {
const rec = await db.covers.get(BD_CACHE_PREFIX + key);
if (rec && rec.blob) return finish(key, URL.createObjectURL(rec.blob), true);
} catch (e) { console.warn('[Backdrop] чтение кэша:', e && e.message); }
}
let blob = null;
try { blob = typeof load === 'function' ? await load() : null; }
catch (e) { console.warn('[Backdrop] исходник обложки недоступен:', e && e.message); }
if (!blob || !blob.size) return null;
try {
const baked = await bakeBackdrop(blob);
if (key) {
try { await db.covers.put(BD_CACHE_PREFIX + key, baked); }
catch (e) { console.warn('[Backdrop] кэш не записан:', e && e.message); }
}
return finish(key, URL.createObjectURL(baked), true);
} catch (e) {
console.warn('[Backdrop] запекание не удалось, отдаю сырую обложку:', e && e.message);
return finish(key, URL.createObjectURL(blob), false);
}
} finally {
if (key) bdPending.delete(key);
}
})();
if (key) bdPending.set(key, job);
return job;
}
/** Фон для трека (обёрка над resolveBackdrop; фасад tagService). */
export async function playerBackdrop(track, { ensureCover } = {}) {
if (!track || typeof ensureCover !== 'function') return null;
let srcUrl = null;
try { srcUrl = await ensureCover(track); }
catch (e) { console.warn('[Backdrop] ensureCover:', e && e.message); }
const key = track.coverKey || null;
if (!srcUrl && !key) return null;
return resolveBackdrop({
key,
load: async () => {
if (srcUrl) return (await fetch(srcUrl)).blob();
const rec = key ? await db.covers.get(key) : null;
return rec && rec.blob ? rec.blob : null;
},
});
}
/** Доминантный цвет обложки для ауры: 8×8, вес у насыщенных пикселей. */
export function dominantColor(url) {
return new Promise(resolve => {
const im = new Image();
im.decoding = 'async';
im.onload = () => {
try {
const c = makeCanvas(8, 8);
const ctx = c.getContext('2d', { willReadFrequently: true });
ctx.drawImage(im, 0, 0, 8, 8);
const d = ctx.getImageData(0, 0, 8, 8).data;
let r = 0, g = 0, b = 0, w = 0;
for (let i = 0; i < d.length; i += 4) {
const R = d[i], G = d[i + 1], B = d[i + 2];
const max = Math.max(R, G, B), min = Math.min(R, G, B);
const sat = max ? (max - min) / max : 0;
const lum = (R + G + B) / 765;
if (lum < 0.06 || lum > 0.97) continue;
const weight = 0.25 + sat * 1.75;
r += R * weight; g += G * weight; b += B * weight; w += weight;
}
if (!w) return resolve(null);
resolve('rgb(' + Math.round(r / w) + ', ' + Math.round(g / w) + ', ' + Math.round(b / w) + ')');
} catch (e) {
console.warn('[Backdrop] доминантный цвет не посчитан:', e && e.message);
resolve(null);
}
};
im.onerror = () => resolve(null);
im.src = url;
});
}
/** Полный сброс кэша фонов (кнопка «очистить кэш» в настройках). */
export function clearBackdropCache() {
for (const rec of bdUrls.values()) {
if (rec && rec.url) { try { URL.revokeObjectURL(rec.url); } catch (_) { /* noop */ } }
}
bdUrls.clear();
bdPending.clear();
console.log('[Backdrop] кэш фонов сброшен');
}
/* ---------- QA: чем вызвана остаточная полоса ---------- */
function mediaCoverage() {
const out = [];
const boxes = [
document.querySelector('.pv-bg'),
document.querySelector('.col-backdrop')
].filter(Boolean);
for (const box of boxes) {
const pr = box.getBoundingClientRect();
if (pr.width < 2 || pr.height < 2) continue;
for (const el of box.querySelectorAll('img')) {
const cs = getComputedStyle(el);
const r = el.getBoundingClientRect();
const gaps = {
left: Math.round(r.left - pr.left),
top: Math.round(r.top - pr.top),
right: Math.round(pr.right - r.right),
bottom: Math.round(pr.bottom - r.bottom)
};
out.push({
node: el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).join('.') : ''),
container: typeof box.className === 'string' ? box.className : '',
visible: parseFloat(cs.opacity) > 0 && cs.visibility !== 'hidden' && cs.display !== 'none',
loaded: !!(el.currentSrc && el.naturalWidth > 0),
natural: el.naturalWidth + '×' + el.naturalHeight,
opacity: cs.opacity,
width: cs.width,
maxWidth: cs.maxWidth,
transform: cs.transform,
gaps,
uncovered: Object.entries(gaps).filter(([, v]) => v > 2).map(([s, v]) => s + ' ' + v + 'px'),
clamped: cs.maxWidth !== 'none' && parseFloat(cs.maxWidth) < parseFloat(cs.width)
});
}
}
return out;
}
/** Реальная диагностика: window.__ONYX_GLASS__.diagnose() */
export function diagnose() {
const de = document.documentElement;
const clientW = de.clientWidth;
const bodyCS = getComputedStyle(document.body);
const report = {
viewport: {
innerWidth: window.innerWidth,
clientWidth: clientW,
rootScrollbarPx: window.innerWidth - clientW
},
rootOverflowX: de.scrollWidth - clientW,
rootOverflowY: de.scrollHeight - de.clientHeight,
bodyMargin: bodyCS.margin,
bodyPadding: bodyCS.padding,
screenFlag: de.getAttribute('data-onyx-screen'),
criticalStyle: !!document.getElementById('onyx-glass-critical'),
glassLink: !!document.getElementById('onyx-player-glass'),
media: mediaCoverage(),
suspects: []
};
const nodes = document.querySelectorAll('body *');
for (const el of nodes) {
const r = el.getBoundingClientRect();
if (r.width < clientW * 0.5 || r.height < 40) continue;
const cs = getComputedStyle(el);
const scrollableY = el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(cs.overflowY);
const gap = clientW - Math.round(r.right);
if (gap > 2 || scrollableY) {
const cls = typeof el.className === 'string' && el.className.trim()
? '.' + el.className.trim().split(/\s+/).join('.')
: '';
report.suspects.push({
node: el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + cls,
rightGapPx: gap,
scrollableY,
overflowY: cs.overflowY,
gutter: cs.scrollbarGutter || 'auto',
position: cs.position
});
}
if (report.suspects.length >= 40) break;
}
const broken = report.media.filter(m => m.visible && m.loaded && m.uncovered.length);
report.verdict = broken.length
? broken.map(m => 'Медиа ' + m.node + ' не закрывает ' + m.container + ': ' + m.uncovered.join(', ') +
(m.clamped ? ' — max-width обрезал заданную ширину' : ''))
: ['Кромка закрыта: корень и видимые медиа-слои доходят до краёв.'];
console.log('[Backdrop] диагностика полосы', report);
if (report.media.length) console.table(report.media);
if (report.suspects.length) console.table(report.suspects);
return report;
}
/* Runtime поднимаем сразу при импорте модуля. */
if (typeof document !== 'undefined' && document.head) ensureGlassStyles();
window.__ONYX_GLASS__ = { diagnose, clearBackdropCache, bakeBackdrop, resolveBackdrop, ensureGlassStyles, BD_CACHE_PREFIX };
// TODO: Future Enhancement — палитра из 2–3 доминант для многоцветной ауры.
export default { bakeBackdrop, resolveBackdrop, playerBackdrop, dominantColor, ensureGlassStyles, clearBackdropCache, diagnose, BD_CACHE_PREFIX };