// js/utils/loader.js
/* ============================================================
ONYX · загрузка ESM-библиотек с fallback (local vendor → CDN),
чтение токенов скина, транслитерация имён файлов.
ФИКС: import('js/vendor/...') — это bare specifier: без записи
в import map он ВСЕГДА падает, и приложение молча уходило на CDN
(в APK без интернета = FFmpeg/wavesurfer не грузятся). Теперь
локальные пути резолвятся в абсолютные URL от document.baseURI.
ИЗМЕНЕНО (рефакторинг, партия A): из utils/helpers.js переехали
loadScript (UMD-библиотеки: jsmediatags / browser-id3-writer,
vendor-first → CDN fallback) и blobToDataURL (FileReader, для
нативного artwork уведомления). helpers.js реэкспортирует оба —
потребители (tagReader, tagMux, coverService, player/metadata)
не менялись. Поведение и тексты ошибок дословно прежние.
ИЗМЕНЕНО (партия U1): loadScript ДЕДУПЛИЦИРУЕТ параллельные
первые вызовы по globalName. Раньше два одновременных ensureLib
(tagReader + coverExtract на старте скана) до загрузки window-
глобала плодили ДВА <script> одного пакета. Теперь второй вызов
ждёт тот же Promise. После неудачи запись снимается — повторная
попытка позже возможна (как и раньше). Порядок URL не менялся.
============================================================ */
/* Резолв спецификатора модуля:
· абсолютные URL (https:, blob:, data:) и ./ ../ / — отдаём как есть;
· bare-пакеты (@capacitor/core, tslib) — обслуживает import map;
· локальные файловые пути (js/vendor/..., assets/...) — в абсолютный
URL относительно документа, иначе import() их не понимает. */
function resolveModuleUrl(url) {
if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('/') || url.startsWith('./') || url.startsWith('../')) return url;
if (url.startsWith('@') || !url.includes('/')) return url;
return new URL(url, document.baseURI).href;
}
export async function importFirst(urls) {
let lastErr;
for (const raw of urls) {
const url = resolveModuleUrl(raw);
try {
const mod = await import(url);
console.log('[Loader] модуль загружен:', url);
return { mod, url };
} catch (e) {
lastErr = e;
console.warn('[Loader] не удалось загрузить', url, e && e.message);
}
}
throw lastErr || new Error('Не удалось загрузить модуль');
}
export async function loadModule(urls) { return (await importFirst(urls)).mod; }
export function readCssVar(name, fallback = '') {
const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
return v || fallback;
}
export function sanitizeFileName(name) {
return String(name || 'audio').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'audio';
}
/* --- Транслитерация RU → LAT для имён файлов --- */
const TRANSLIT = {
а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i',
й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't',
у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '',
э: 'e', ю: 'yu', я: 'ya'
};
export function translit(str) {
return String(str || '').split('').map(ch => {
const low = ch.toLowerCase();
if (!(low in TRANSLIT)) return ch;
const m = TRANSLIT[low];
if (!m) return '';
return ch === low ? m : m.toUpperCase();
}).join('');
}
/* «жопа XXL» → «zhopa-XXL»: регистр латиницы сохраняется, пробелы → дефис */
export function slugifyName(str) {
const t = translit(String(str || ''));
return t.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'track';
}
export function mimeFor(ext) {
return { mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', opus: 'audio/ogg' }[ext] || 'application/octet-stream';
}
export const clamp01 = v => Math.min(1, Math.max(0, Number(v) || 0));
/* Дедуп параллельных загрузок: globalName → Promise в полёте.
Запись снимается при любом settle — повтор после неудачи возможен. */
const scriptLoading = new Map();
/* Загрузка внешней UMD-библиотеки: сначала локальный vendor (офлайн в APK), затем CDN.
Перенесено из helpers.js (партия A); дедуп добавлен в партии U1. */
export function loadScript(urls, globalName) {
if (window[globalName]) return Promise.resolve(window[globalName]);
const shared = scriptLoading.get(globalName);
if (shared) return shared;
const job = new Promise((resolve, reject) => {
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
scriptLoading.set(globalName, job);
job.catch(() => {}).finally(() => {
if (scriptLoading.get(globalName) === job) scriptLoading.delete(globalName);
});
return job;
}
/* Blob → dataURL (FileReader). Перенесено из helpers.js дословно:
единственный потребитель — player/metadata (base64-artwork в нативное
уведомление Media3). */
export function blobToDataURL(blob) {
return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
}