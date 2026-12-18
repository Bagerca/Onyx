// js/services/trackColorService.js
/* ============================================================
ONYX · Цвета треков для адаптивной темы (Onyx Adaptive).
Источник правды — onyx-colors.json в КОРНЕ музыкальной папки:
ключ = относительный путь трека (переживает рескан и смену
mtime; при переименовании fileService зовёт replaceTrackId).
Зеркало в db.kv — fallback, когда папка недоступна для записи
(web inputPick без dirHandle / отозванные права).
В Store цвета НЕ живут: 5000 патчей на bulk-подбор убили бы
виртуальные списки. Паттерн artistAvatarService — сервис + RAM
+ точечное событие 'onyx:trackcolor' {id|null}.
Правила:
· manual — вечный, смена обложки его не трогает;
· auto — инвалидируется по coverKey, ленивый пересчёт;
· bulkAuto — параллелизм по тиру, отмена между треками,
  один persist в конце; Store.library.scan НЕ трогаем.
init() идемпотентен и ленив (плеер/редактор/настройки зовут
сами) — app.js не меняется.
============================================================ */
import db from '../utils/db.js';
import store from '../store.js';
import fileService from './fileService.js';
import tagService from './tagService.js';
import { dominantColor } from '../utils/backdrop.js';
import { parseColor } from '../utils/color.js';
import { normalizeHex, rgbToHex } from '../utils/accentPalette.js';
import perf from '../utils/perf.js';
import { withLock } from '../utils/locks.js';
import { sleep } from '../utils/helpers.js';
import { audit } from '../utils/audit.js';
import { toast } from '../components/modal.js';
import { t } from '../utils/strings.js';

export const COLORS_FILE = 'onyx-colors.json';
const KV_KEY = 'trackColors';
const SCHEMA_VERSION = 1;
const PERSIST_DEBOUNCE_MS = 1200;
const LOCK_KEY = 'onyx:colors-sidecar';

/* RAM: путь → запись; id → путь (индекс из Store). */
const byPath = new Map();
const byId = new Map();
const pending = new Map();      // id → Promise ленивого авто-расчёта (дедуп)

let loading = null, loaded = false, wired = false;
let lastSourceSig = 'none';
let dirty = false, persistTimer = 0;
let fileWarned = false;         // одноразовый тост «файл не записан»
let bulkRunning = false;

const sourceSig = s => (s ? s.kind + ':' + s.name : 'none');

function emit(id) {
try { window.dispatchEvent(new CustomEvent('onyx:trackcolor', { detail: { id: id || null } })); }
catch (_) { /* noop */ }
}

function reindex() {
byId.clear();
for (const tr of store.get().library.tracks) byId.set(tr.id, tr.path);
}

function entryOf(track) {
if (!track) return null;
const path = byId.get(track.id) || track.path;
return path ? (byPath.get(path) || null) : null;
}

function setEntry(track, { hex, src, coverKey }) {
const path = track.path || byId.get(track.id);
if (!path || !hex) return;
byPath.set(path, {
hex, src,
coverKey: coverKey || null,
mtime: track.mtime || 0,
updatedAt: Date.now(),
});
byId.set(track.id, path);
schedulePersist();
}

function removeEntry(track) {
const path = byId.get(track.id) || track.path;
if (!path || !byPath.has(path)) return;
byPath.delete(path);
schedulePersist();
}

/* ---------- персист: kv всегда, файл — best effort ---------- */
function serialize() {
const colors = {};
for (const [path, e] of byPath) {
colors[path] = { hex: e.hex, src: e.src, coverKey: e.coverKey || null, mtime: e.mtime || 0, updatedAt: e.updatedAt || 0 };
}
return { app: 'onyx', version: SCHEMA_VERSION, updatedAt: Date.now(), colors };
}

function schedulePersist() {
dirty = true;
if (persistTimer) clearTimeout(persistTimer);
persistTimer = setTimeout(() => {
persistTimer = 0;
persistNow().catch(e => console.warn('[TrackColor] persist:', e && e.message));
}, PERSIST_DEBOUNCE_MS);
}

export async function persistNow() {
if (persistTimer) { clearTimeout(persistTimer); persistTimer = 0; }
if (!dirty) return;
dirty = false;
const snapshot = serialize();
const src = store.get().library.source;
await withLock(LOCK_KEY, async () => {
/* kv — всегда: цвета переживают перезапуск даже без папки. */
try {
await db.kv.set(KV_KEY, { source: src ? { kind: src.kind, name: src.name } : null, updatedAt: snapshot.updatedAt, colors: snapshot.colors });
} catch (e) { console.warn('[TrackColor] kv persist:', e && e.message); }
/* Файл в папке — источник правды, отказ не ломает UI. */
try {
await fileService.writeFolderText(COLORS_FILE, JSON.stringify(snapshot));
fileWarned = false;
console.log('[TrackColor] JSON сохранён:', Object.keys(snapshot.colors).length, 'записей');
} catch (e) {
console.warn('[TrackColor] JSON в папку не записан:', e && (e.code || e.message));
if (!fileWarned) { fileWarned = true; toast(t('trackColor.fileWarn'), 'warning', 6000); }
}
});
}

/* ---------- загрузка: файл ⊕ kv (побеждает более свежая запись) ---------- */
function validEntry(e) {
if (!e || typeof e !== 'object') return null;
const hex = normalizeHex(e.hex);
if (!hex) return null;
const src = e.src === 'manual' ? 'manual' : 'auto';
return { hex, src, coverKey: typeof e.coverKey === 'string' ? e.coverKey : null, mtime: Number(e.mtime) || 0, updatedAt: Number(e.updatedAt) || 0 };
}

function mergeColors(colors) {
if (!colors || typeof colors !== 'object') return 0;
let n = 0;
for (const [path, raw] of Object.entries(colors)) {
const e = validEntry(raw);
if (!e || !path) continue;
const cur = byPath.get(path);
if (!cur || (e.updatedAt || 0) >= (cur.updatedAt || 0)) { byPath.set(path, e); n++; }
}
return n;
}

async function loadAll() {
byPath.clear();
/* kv-зеркало принимаем только для ТЕКУЩЕГО источника. */
let kvColors = null;
try {
const rec = await db.kv.get(KV_KEY);
const cur = sourceSig(store.get().library.source);
if (rec && rec.colors && sourceSig(rec.source) === cur) kvColors = rec.colors;
} catch (e) { console.warn('[TrackColor] kv load:', e && e.message); }
let fileColors = null, fileBroken = false;
try {
const text = await fileService.readFolderText(COLORS_FILE);
if (text) {
try {
const parsed = JSON.parse(text);
if (parsed && parsed.app === 'onyx' && parsed.colors && typeof parsed.colors === 'object') fileColors = parsed.colors;
else fileBroken = true;
} catch (_) { fileBroken = true; }
}
} catch (e) { console.warn('[TrackColor] чтение JSON:', e && e.message); }
if (fileBroken) {
console.warn('[TrackColor] JSON повреждён — восстанавливаю из kv/чистого листа');
audit('color.fileCorrupt', {});
}
mergeColors(kvColors);
mergeColors(fileColors);
/* Само-лечение: kv знал больше, чем файл (или файл битый) — перепишем. */
if (kvColors && (fileBroken || !fileColors)) schedulePersist();
}

/* ---------- инициализация (ленивая, идемпотентная) ---------- */
export function init() {
if (loading) return loading;
loading = (async () => {
try {
await fileService.ready();
lastSourceSig = sourceSig(store.get().library.source);
await loadAll();
reindex();
if (!wired) {
wired = true;
store.subscribe(['library'], onLibrary, s => [s.library.tracks, s.library.source]);
}
loaded = true;
console.log('[TrackColor] готов:', byPath.size, 'цветов (' + stats().manual + ' ручных)');
emit(null);
} catch (e) {
console.warn('[TrackColor] init:', e && e.message);
loaded = true;
}
})();
return loading;
}

function onLibrary() {
const sig = sourceSig(store.get().library.source);
if (sig === lastSourceSig) { reindex(); return; }
const sameFolder = false; // смена источника: старую папку писать уже нельзя
lastSourceSig = sig;
if (persistTimer) { clearTimeout(persistTimer); persistTimer = 0; }
if (dirty) console.warn('[TrackColor] источник сменился до записи — отложенные цвета останутся в kv');
dirty = false;
fileWarned = false;
console.log('[TrackColor] источник сменился — перечитываю цвета');
loadAll()
.then(() => { reindex(); emit(null); })
.catch(e => console.warn('[TrackColor] reload:', e && e.message));
void sameFolder;
}

/* ---------- чтение ---------- */
/** Синхронный кэш (мгновенная покраска без flash). null — нет/не загружено. */
export function getColor(track) {
const e = entryOf(track);
return e ? e.hex : null;
}

export function sourceOf(track) {
const e = entryOf(track);
return e ? e.src : null;
}

/** Ленивый авто-расчёт доминанты. Никогда не бросает. */
async function computeAuto(track) {
try {
let url = null;
try { url = await tagService.ensureCover(track); }
catch (e) { console.warn('[TrackColor] обложка:', track.name, e && e.message); }
const fresh = store.findTrack(track.id) || track;
if (!url) {
/* Обложку удалили — устаревший auto-цвет не должен переживать. */
const e = entryOf(fresh);
if (e && e.src === 'auto' && e.coverKey !== (fresh.coverKey || null)) removeEntry(fresh);
return null;
}
const css = await dominantColor(url);
if (!css) return null; // монохром/пусто — честный нейтральный
const hex = rgbToHex(parseColor(css));
if (!hex) return null;
setEntry(fresh, { hex, src: 'auto', coverKey: fresh.coverKey || null });
return hex;
} catch (e) {
console.warn('[TrackColor] auto:', track && track.name, e && e.message);
return null;
}
}

/**
* Главный вход для UI: manual сразу, auto — из кэша или лениво.
* @returns {Promise<string|null>} '#RRGGBB' | null (нейтральный)
*/
export async function ensureColor(track) {
if (!track || !track.id) return null;
await init();
const fresh = store.findTrack(track.id) || track;
const e = entryOf(fresh);
if (e && e.src === 'manual') return e.hex;
if (e && e.src === 'auto' && e.coverKey && e.coverKey === fresh.coverKey) return e.hex;
const shared = pending.get(fresh.id);
if (shared) return shared;
const job = computeAuto(fresh).finally(() => { if (pending.get(fresh.id) === job) pending.delete(fresh.id); });
pending.set(fresh.id, job);
return job;
}

/* ---------- мутации ---------- */
/** Ручной цвет (редактор/пипетка). Коммит сразу, аудиофайл не трогается. */
export async function setManual(track, hexInput) {
await init();
const hex = normalizeHex(hexInput);
if (!track || !track.id || !hex) return null;
const fresh = store.findTrack(track.id) || track;
setEntry(fresh, { hex, src: 'manual', coverKey: fresh.coverKey || null });
emit(fresh.id);
audit('color.manual', { id: fresh.id, hex });
console.log('[TrackColor] ручной цвет:', fresh.name, hex);
return hex;
}

/** Явный авто-подбор из обложки (кнопка редактора): перезаписывает и manual. */
export async function autoColor(track) {
if (!track || !track.id) return null;
await init();
const fresh = store.findTrack(track.id) || track;
const hex = await computeAuto(fresh);
emit(fresh.id);
if (hex) console.log('[TrackColor] авто из обложки:', fresh.name, hex);
return hex;
}

/** Сброс ручного → ленивый авто (или нейтраль, если обложки нет). */
export async function clearToAuto(track) {
if (!track || !track.id) return null;
await init();
const fresh = store.findTrack(track.id) || track;
removeEntry(fresh);
emit(fresh.id);
return ensureColor(fresh);
}

/**
* Перенос при переименовании файла (хук fileService.rename).
* Синхронный RAM-remap + отложенная запись JSON.
*/
export function replaceTrackId(oldId, newId, oldPath, newPath) {
if (!oldId || !newId || oldId === newId) return;
const fromPath = oldPath || byId.get(oldId);
const entry = fromPath ? byPath.get(fromPath) : null;
byId.delete(oldId);
if (newPath) byId.set(newId, newPath);
if (entry && newPath && newPath !== fromPath) {
byPath.delete(fromPath);
byPath.set(newPath, { ...entry, updatedAt: Date.now() });
schedulePersist();
}
emit(newId);
console.log('[TrackColor] перенос цвета:', oldId, '→', newId);
}

/* ---------- массовый подбор ---------- */
/**
* @param {{onProgress?:Function,isCancelled?:Function}} hooks
* @returns {{ok,total,done,colored,painted,skipped,kept,cancelled,ms}}
*/
export async function bulkAuto(hooks = {}) {
if (bulkRunning) return { ok: false, reason: 'busy', total: 0, done: 0, colored: 0, painted: 0, skipped: 0, kept: 0, cancelled: false, ms: 0 };
await init();
bulkRunning = true;
const onProgress = typeof hooks.onProgress === 'function' ? hooks.onProgress : () => {};
const cancelled = typeof hooks.isCancelled === 'function' ? hooks.isCancelled : () => false;
const tracks = store.get().library.tracks.slice();
const total = tracks.length;
const batch = Math.max(2, perf.caps().coversConcurrency);
const t0 = performance.now();
let done = 0, colored = 0, painted = 0, skipped = 0, kept = 0, isCancelled = false;
const report = () => { try { onProgress({ done, total }); } catch (e) { console.warn('[TrackColor] onProgress', e && e.message); } };
audit('color.bulk.start', { total });
console.log('[TrackColor] массовый подбор:', total, 'треков, параллелизм', batch);
report();
try {
for (let i = 0; i < tracks.length; i += batch) {
if (cancelled()) { isCancelled = true; break; }
const slice = tracks.slice(i, i + batch);
await Promise.all(slice.map(async tr => {
if (cancelled()) return;
const fresh = store.findTrack(tr.id);
if (!fresh) { skipped++; done++; report(); return; }
const e = entryOf(fresh);
if (e && e.src === 'manual') { kept++; done++; report(); return; }
if (e && e.src === 'auto' && e.coverKey && e.coverKey === fresh.coverKey) { colored++; done++; report(); return; }
const hex = await computeAuto(fresh);
done++;
if (hex) { colored++; painted++; emit(fresh.id); }
else skipped++;
report();
}));
await sleep(0); // уступаем кадр — прогресс/кнопка отмены дышат
}
if (cancelled()) isCancelled = true;
await persistNow();
} catch (e) {
console.error('[TrackColor] bulk упал:', e);
await persistNow().catch(() => {});
} finally {
bulkRunning = false;
}
const ms = Math.round(performance.now() - t0);
audit('color.bulk.done', { total, colored, painted, skipped, kept, cancelled: isCancelled || undefined, ms });
console.log(`[TrackColor] итог: окрашено ${colored} (новых ${painted}), без обложки ${skipped}, ручных ${kept}` + (isCancelled ? ', отменено' : '') + `, ${ms} мс`);
return { ok: true, total, done, colored, painted, skipped, kept, cancelled: isCancelled, ms };
}

/* ---------- прочее ---------- */
export function stats() {
let manual = 0;
for (const e of byPath.values()) if (e.src === 'manual') manual++;
return { total: byPath.size, manual, auto: byPath.size - manual, loaded, file: COLORS_FILE };
}

/** Сброс библиотеки (настройки): чистим RAM+kv. Файл в папке — данные пользователя, НЕ трогаем. */
export async function reset() {
if (persistTimer) { clearTimeout(persistTimer); persistTimer = 0; }
dirty = false;
byPath.clear();
byId.clear();
pending.clear();
try { await db.kv.set(KV_KEY, null); } catch (e) { console.warn('[TrackColor] reset kv:', e && e.message); }
emit(null);
console.log('[TrackColor] кэш цветов сброшен (файл в папке сохранён)');
}

// TODO: Future Enhancement — облачная синхронизация палитры и
// ручные цвета альбомов/артистов поверх того же сайдкар-контракта.
export default {
init, getColor, sourceOf, ensureColor, setManual, autoColor, clearToAuto,
replaceTrackId, bulkAuto, persistNow, stats, reset, COLORS_FILE,
};