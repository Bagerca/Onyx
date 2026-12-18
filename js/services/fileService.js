// js/services/fileService.js
/* ============================================================
ONYX · Файловый сервис.
ФИКС «ФАЙЛ НЕ ВИДНО В ПАПКЕ» (главная причина):
классификация «аудио/картинка» шла по сырому имени. Имя из загрузки
с невидимым мусором (ZWSP U+200B, BOM, NBSP, хвостовой пробел/точка,
полноширинные символы) давало расширение 'm4a​' → не аудио →
файл МОЛЧА выбрасывался. Рескан не помогал, помогало только
переименование. Теперь два независимых пути:
1) helpers.isAudio нормализует имя (NFKC + вырезание невидимок);
2) если имя не опознано — запись добирается по MIME (File.type в
   web, колонка MIME в SAF, mimeType у FilePicker). Аудио без
   внятного расширения больше не теряется; расширение берётся
   из MIME и кладётся в трек как e.ext.
Само имя и путь НЕ нормализуются — по ним открываются хэндлы.
ОБХОД КАТАЛОГА ДВУХФАЗНЫЙ: во время итерации values() нельзя звать
другие async-методы того же directory-handle — Chromium теряет
записи без исключения. Сначала снимок каталога, потом getFile().
getFile() при отказе повторяется через свежий dir.getFileHandle.
НИЧЕГО НЕ ТЕРЯЕТСЯ МОЛЧА: scanReport() = {skipped, ignored,
collisions, byMime}; пропущенные файлы дают тост, неопознанные
видны в консоли (window.__ONYX_SCAN__.report()).
Коллизии DJB2-хэша id разведены солёным id (иначе Store/IndexedDB
затирали один из треков).
Теги: трек пропускается сканом только если файл не изменился И
теги уже прочитаны (tagsOk) — прерванное чтение добирается ресканом.
Прочее сохранено 1:1: SAF-first, гонка restore/ready, частичное
чтение head, три стратегии overwrite, rename с переносом id.
============================================================ */
import db from '../utils/db.js';
import store from '../store.js';
import { hashId, isAudio, isImage, imageMime, baseName, extOf, audioExtFromMime, isNative, capPlugin } from '../utils/helpers.js';
import { bytesToB64, b64ToBytes, blobToBytes } from '../utils/bytes.js';
import { mimeFor } from '../utils/loader.js';
import { toast } from '../components/modal.js';
import { t } from '../utils/strings.js';
const CAP = 5000;
const IMAGE_CAP = 400;
const RESTORE_TIMEOUT_MS = 25000;
/* Сколько «неопознанных» записей пробуем добрать по MIME (getFile —
только метаданные, тело не читается). */
const UNKNOWN_PROBE_CAP = 800;
const IGNORED_REPORT_CAP = 60;
let webFiles = new Map(), dirHandle = null, safTree = null, needsRescan = false;
let webImages = new Map(), safImages = [];
let inited = false;
let restoring = null, restoreDone = false, restoreGen = 0, waitLogged = false;
/* Отчёт последнего обхода/скана. */
let scanSkipped = [];
let scanIgnored = [];
let scanCollisions = [];
let scanByMime = 0;
export async function init() {
try { dirHandle = (await db.kv.get('dirHandle')) || null; } catch (e) { console.warn('[FS] dirHandle', e); }
try { safTree = (await db.kv.get('safTree')) || null; } catch (e) { console.warn('[FS] safTree', e); }
inited = true;
}
async function ensureInit() { if (!inited) await init(); }
function markRestored() {
restoreGen++;
restoreDone = true;
restoring = Promise.resolve(true);
}
async function doRestore(gen) {
await ensureInit();
const source = store.get().library.source;
if (!source) return true;
if (source.kind === 'web') {
if (!dirHandle) { needsRescan = true; return false; }
let perm = await dirHandle.queryPermission({ mode: 'readwrite' });
if (perm !== 'granted') perm = await dirHandle.queryPermission({ mode: 'read' });
if (perm !== 'granted') { needsRescan = true; console.warn('[FS] нет прав на папку — нужен рескан'); return false; }
const entries = await walkHandle(dirHandle);
if (gen !== restoreGen) { console.log('[FS] обход устарел — папка уже перечитана'); return true; }
webFiles = new Map(entries.map(e => [e.path, e.file]));
needsRescan = false;
console.log(`[FS] web-доступ восстановлен: ${webFiles.size} аудио, ${webImages.size} картинок`);
return true;
}
if (source.kind === 'native' && safTree) {
try {
const SS = capPlugin('ScopedStorage');
if (SS && typeof SS.listFiles === 'function') {
await SS.listFiles({ uri: safTree });
console.log('[FS] SAF-дерево доступно:', source.name);
return true;
}
needsRescan = true;
return false;
} catch (e) {
console.warn('[FS] SAF restore', e && e.message);
needsRescan = true;
return false;
}
}
return true;
}
export function restoreWeb() {
if (restoring) return restoring;
const gen = restoreGen;
restoring = doRestore(gen)
.catch(e => { console.warn('[FS] restoreWeb:', e && e.message); needsRescan = true; return false; })
.then(ok => { restoreDone = true; return ok !== false; });
return restoring;
}
export async function ready() {
if (restoreDone) return true;
const job = restoreWeb();
if (!waitLogged) { waitLogged = true; console.log('[FS] чтение ждёт восстановления доступа к папке…'); }
let timer = 0;
try {
await Promise.race([
job,
new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('restoreTimeout')), RESTORE_TIMEOUT_MS); }),
]);
} catch (e) {
console.warn('[FS] доступ не восстановлен вовремя:', e && e.message);
} finally {
clearTimeout(timer);
waitLogged = false;
}
return restoreDone;
}
/* ---------- File System Access: устаревшее состояние ---------- */
const STALE_NAMES = new Set(['InvalidStateError', 'NotFoundError', 'NotReadableError']);
function isStaleState(e) {
const n = e && e.name;
const m = String((e && e.message) || '');
return STALE_NAMES.has(n) || /state cached|changed since|could not be read|no longer|modified/i.test(m);
}
function unsupported(code) {
const e = new Error(code);
e.code = code;
e.reason = code;
return e;
}
function safeDecode(s) {
try { return decodeURIComponent(s); }
catch (_) { return String(s || ''); }
}
function pathParts(path) { return String(path || '').split('/').filter(Boolean); }
function fileNameOf(path) { const p = pathParts(path); return p[p.length - 1] || ''; }
async function parentOf(path) {
const parts = pathParts(path);
let dir = dirHandle;
for (let i = 0; i < parts.length - 1; i++) dir = await dir.getDirectoryHandle(parts[i]);
return dir;
}
async function resolveFileHandle(path, { create = false } = {}) {
const parts = pathParts(path);
let dir = dirHandle;
for (let i = 0; i < parts.length - 1; i++) dir = await dir.getDirectoryHandle(parts[i]);
return dir.getFileHandle(parts[parts.length - 1], { create });
}
async function writeBlobToHandle(fh, blob) {
const w = await fh.createWritable({ keepExistingData: false });
try {
await w.write(blob);
await w.close();
} catch (e) {
try { if (typeof w.abort === 'function') await w.abort(); } catch (_) { /* noop */ }
throw e;
}
}
/** Свежий снимок File с диска (лечит устаревший кэш webFiles). */
async function refreshWebFile(track) {
if (!dirHandle || !track || !track.path) return null;
try {
const fh = await resolveFileHandle(track.path);
const f = await fh.getFile();
webFiles.set(track.path, f);
return f;
} catch (e) {
console.warn('[FS] refreshWebFile:', track.path, e && e.message);
return null;
}
}
async function readSlice(file, head) {
const slice = head ? file.slice(0, head) : file;
return new Uint8Array(await slice.arrayBuffer());
}
/**
* File из записи каталога. Отказ entry.getFile() повторяется через
* СВЕЖИЙ хэндл каталога, и только затем файл считается пропущенным.
* skipped=null → тихий режим (картинки и MIME-пробы не критичны).
*/
async function fileOf(dir, entry, path, skipped) {
try {
return await entry.getFile();
} catch (e) {
try {
const fh = await dir.getFileHandle(entry.name);
return await fh.getFile();
} catch (e2) {
const err = e2 || e;
console.warn('[FS] файл пропущен:', path, err && (err.name || err.message));
if (skipped) {
skipped.push({
path,
reason: isStaleState(err) ? 'stale' : 'unreadable',
detail: String((err && err.name ? err.name + ': ' : '') + (err && err.message || err)),
});
}
return null;
}
}
}
/* Обход web-папки: снимок каталога → операции → добор по MIME. */
async function walkHandle(handle) {
const out = [];
const skipped = [];
const unknown = [];
webImages = new Map();
async function walk(dir, prefix) {
/* Фаза 1: вычитываем итератор ДО КОНЦА, ничего больше не трогая. */
const snapshot = [];
try {
for await (const entry of dir.values()) snapshot.push(entry);
} catch (e) {
console.warn('[FS] обход каталога прерван:', prefix || '(корень)', e && e.message);
skipped.push({ path: prefix || '(каталог)', reason: 'iterate', detail: String(e && e.message || e) });
}
/* Фаза 2: только теперь getFile() и рекурсия. */
for (const entry of snapshot) {
if (out.length >= CAP) return;
const path = prefix ? prefix + '/' + entry.name : entry.name;
if (entry.kind === 'directory') { await walk(entry, path); continue; }
if (isAudio(entry.name)) {
const file = await fileOf(dir, entry, path, skipped);
if (file) out.push({ path, file });
continue;
}
if (isImage(entry.name) && webImages.size < IMAGE_CAP) {
const file = await fileOf(dir, entry, path, null);
if (file) webImages.set(path, file);
continue;
}
unknown.push({ dir, entry, path });
}
}
await walk(handle, '');
/* Добор по MIME: имя нечитаемо (невидимки/нет расширения), но
содержимое — аудио. getFile читает только метаданные. */
let byMime = 0;
const ignored = [];
for (const u of unknown.slice(0, UNKNOWN_PROBE_CAP)) {
if (out.length >= CAP) break;
const file = await fileOf(u.dir, u.entry, u.path, null);
if (!file) continue;
const ext = audioExtFromMime(file.type);
if (ext) {
out.push({ path: u.path, file, ext });
byMime++;
console.log('[FS] аудио опознано по MIME:', u.path, '→', file.type, ext);
continue;
}
if (isImage(file.type) && webImages.size < IMAGE_CAP) { webImages.set(u.path, file); continue; }
if (ignored.length < IGNORED_REPORT_CAP) ignored.push({ path: u.path, type: file.type || '' });
}
if (unknown.length > UNKNOWN_PROBE_CAP) {
console.warn('[FS] неопознанных записей больше лимита MIME-пробы:', unknown.length);
}
scanSkipped = skipped;
scanIgnored = ignored;
scanByMime = byMime;
if (skipped.length) console.warn('[FS] пропущено при обходе:', skipped.length, skipped);
if (ignored.length) console.log('[FS] не аудио (первые ' + ignored.length + '):', ignored);
if (byMime) console.log('[FS] добрано по MIME:', byMime);
return out;
}
function normFiles(res) { return (res && (res.files || res.entries)) || (Array.isArray(res) ? res : []); }
function isDir(f) { return f.type === 'directory' || f.isDirectory === true || f.mime === 'vnd.android.document/directory'; }
async function walkSaf(treeUri) {
const SS = capPlugin('ScopedStorage');
if (!SS || typeof SS.listFiles !== 'function') { const e = new Error('safMissing'); e.code = 'nativeMissing'; throw e; }
const out = [];
const skipped = [];
const ignored = [];
safImages = [];
let byMime = 0;
const t0 = performance.now();
async function walk(uri, prefix) {
let res;
try { res = await SS.listFiles({ uri }); }
catch (e) {
console.warn('[FS] SAF listFiles', uri, e && e.message);
skipped.push({ path: prefix || '(каталог)', reason: 'list', detail: String(e && e.message || e) });
return;
}
const dirs = [];
for (const f of normFiles(res)) {
if (out.length >= CAP) return;
const name = f.name || safeDecode(String(f.uri).split('/').pop() || '');
const path = prefix ? prefix + '/' + name : name;
const mime = f.mime || f.mimeType || '';
if (isDir(f)) { dirs.push({ uri: f.uri, path }); continue; }
/* MIME-путь бесплатный: колонка уже пришла курсором. */
const mimeExt = audioExtFromMime(mime);
if (isAudio(name) || mimeExt) {
const e = { path, name, size: f.size || 0, mtime: f.lastModified || f.mtime || 0, uri: f.uri, native: true };
if (!isAudio(name) && mimeExt) {
e.ext = mimeExt;
byMime++;
console.log('[FS] SAF аудио опознано по MIME:', path, '→', mime, mimeExt);
}
out.push(e);
continue;
}
if ((isImage(name) || /^image\//i.test(mime)) && safImages.length < IMAGE_CAP) {
safImages.push({ path, name, size: f.size || 0, mtime: f.lastModified || f.mtime || 0, uri: f.uri, source: 'native' });
continue;
}
if (ignored.length < IGNORED_REPORT_CAP) ignored.push({ path, type: mime });
}
for (const d of dirs) { if (out.length >= CAP) break; await walk(d.uri, d.path); }
}
await walk(treeUri, '');
scanSkipped = skipped;
scanIgnored = ignored;
scanByMime = byMime;
if (skipped.length) console.warn('[FS] SAF пропущено при обходе:', skipped.length, skipped);
console.log(`[FS] SAF-обход: ${out.length} аудио (по MIME ${byMime}), ${safImages.length} картинок за ${Math.round(performance.now() - t0)} мс`);
return out;
}
function inputPick() {
return new Promise(resolve => {
const input = document.createElement('input');
input.type = 'file'; input.multiple = true; input.setAttribute('webkitdirectory', ''); input.style.display = 'none';
document.body.appendChild(input);
input.addEventListener('change', () => {
const all = Array.from(input.files || []);
const files = [];
let byMime = 0;
webImages = new Map();
for (const f of all) {
const mimeExt = audioExtFromMime(f.type);
if (isAudio(f.name)) { files.push({ path: f.webkitRelativePath || f.name, file: f }); continue; }
if (mimeExt) {
files.push({ path: f.webkitRelativePath || f.name, file: f, ext: mimeExt });
byMime++;
console.log('[FS] input аудио опознано по MIME:', f.name, '→', f.type, mimeExt);
continue;
}
if ((isImage(f.name) || /^image\//i.test(f.type || '')) && webImages.size < IMAGE_CAP) {
webImages.set(f.webkitRelativePath || f.name, f);
}
}
const first = input.files && input.files[0];
const name = first && first.webkitRelativePath ? first.webkitRelativePath.split('/')[0] : 'Music';
scanSkipped = [];
scanIgnored = [];
scanByMime = byMime;
input.remove(); resolve({ entries: files, name, kind: 'web' });
}, { once: true });
input.addEventListener('cancel', () => { input.remove(); resolve(null); }, { once: true });
input.click();
});
}
async function nativePickFiles() {
const FilePicker = capPlugin('FilePicker');
if (!FilePicker) { const e = new Error('nativeMissing'); e.code = 'nativeMissing'; throw e; }
const res = await FilePicker.pickFiles({ types: ['audio/*'], multiple: true, readData: false });
const entries = [];
let byMime = 0;
for (const f of (res.files || [])) {
const mimeExt = audioExtFromMime(f.mimeType || f.mime);
if (!isAudio(f.name) && !mimeExt) continue;
const e = {
path: f.path || f.uri || f.name, name: f.name, size: f.size || 0,
mtime: f.modifiedAt || f.mtime || 0, uri: f.path || f.uri, native: true
};
if (!isAudio(f.name) && mimeExt) { e.ext = mimeExt; byMime++; }
entries.push(e);
}
scanByMime = byMime;
const SS = capPlugin('ScopedStorage');
if (SS && typeof SS.persistPermissions === 'function' && entries.length) {
try { await SS.persistPermissions({ uris: entries.map(e => e.uri) }); }
catch (e) { console.warn('[FS] persistPermissions', e && e.message); }
}
console.log(`[FS] FilePicker: выбрано ${entries.length} (по MIME ${byMime})`);
return { entries, name: 'Выбранные файлы', kind: 'native' };
}
async function nativePickFolder() {
const SS = capPlugin('ScopedStorage');
if (!SS || typeof SS.openDocumentTree !== 'function') {
console.error('[FS] ScopedStorage недоступен — выбор папки невозможен');
const e = new Error('ScopedStorage plugin missing'); e.code = 'nativeMissing'; throw e;
}
let res;
try { res = await SS.openDocumentTree(); }
catch (e) {
if (String(e && e.message).includes('cancelled')) return null;
throw e;
}
const uri = res && (res.uri || res.treeUri);
if (!uri) return null;
safTree = uri;
try { await db.kv.set('safTree', uri); } catch (e) { console.warn('[FS] safTree persist', e); }
const entries = await walkSaf(uri);
return { entries, name: (res && res.name) || 'Music', kind: 'native' };
}
export async function pickFolder() {
if (isNative()) return nativePickFolder();
if (window.showDirectoryPicker) {
try {
const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
dirHandle = handle;
try { await db.kv.set('dirHandle', handle); } catch (e) { console.warn('[FS] handle persist', e); }
const entries = await walkHandle(handle);
webFiles = new Map(entries.map(e => [e.path, e.file]));
markRestored(); needsRescan = false;
return { entries, name: handle.name, kind: 'web' };
} catch (e) { if (e && e.name === 'AbortError') return null; console.warn('[FS] fallback', e); }
}
const picked = await inputPick(); if (!picked) return null;
webFiles = new Map(picked.entries.map(e => [e.path, e.file]));
markRestored(); needsRescan = false;
return picked;
}
export async function scan(picked) {
const { entries, name, kind } = picked;
markRestored();
if (!entries.length) { toast(t('toast.scanEmpty'), 'warning'); return 0; }
if (entries.length >= CAP) toast(t('toast.scanCap'), 'warning');
store.setScan({ status: 'scanning', total: entries.length, done: 0, error: null });
const old = new Map(store.get().library.tracks.map(tr => [tr.id, tr]));
const tracks = [], fresh = [];
/* Коллизии DJB2: разные пути не имеют права схлопнуться в один id. */
const claimed = new Map();
scanCollisions = [];
const idFor = path => {
const base = hashId(kind + ':' + path);
const owner = claimed.get(base);
if (owner === undefined || owner === path) { claimed.set(base, path); return base; }
let id = hashId(kind + ':' + path + ':alt');
let n = 2;
while (claimed.has(id) && claimed.get(id) !== path) { id = hashId(kind + ':' + path + ':alt' + n); n++; }
claimed.set(id, path);
scanCollisions.push({ path, base, id });
console.warn('[FS] коллизия id трека, выдан солёный:', path, base, '→', id);
return id;
};
let requeued = 0;
for (const e of entries) {
const file = e.file, size = file ? file.size : e.size, mtime = file ? file.lastModified : e.mtime;
const id = idFor(e.path), prev = old.get(id);
const unchanged = prev && prev.size === size && prev.mtime === mtime;
/* Теги могли быть не дочитаны (очередь прервана/упала) — добираем. */
const needsTags = !prev || !prev.tagsOk;
/* ext: MIME-путь важнее имени (имя может быть нечитаемым). */
const ext = e.ext || extOf(e.name || (file && file.name) || e.path);
const track = unchanged ? { ...prev, uri: e.uri || prev.uri, ext: prev.ext || ext } : {
id, path: e.path, name: file ? file.name : e.name, ext, size, mtime, source: kind,
title: baseName(file ? file.name : e.name), artist: '', album: '', year: '', genre: '', duration: 0,
coverKey: null, addedAt: Date.now(), uri: e.uri || null, tagsOk: false
};
tracks.push(track);
if (!unchanged || needsTags) {
fresh.push(track);
if (unchanged && needsTags) requeued++;
}
}
store.setTracks(tracks, { kind, name });
await db.tracks.clear(); await db.tracks.putMany(tracks); await db.kv.set('source', { kind, name });
store.setScan({ status: 'idle', done: entries.length });
if (requeued) console.log('[FS] рескан добирает теги у непрочитанных треков:', requeued);
if (scanSkipped.length) {
console.warn('[FS] ВНИМАНИЕ: при обходе пропущено файлов:', scanSkipped.length, scanSkipped);
toast(t('toast.scanSkipped', { n: scanSkipped.length }), 'warning', 7000);
}
if (fresh.length) { const ts = await import('./tagService.js'); ts.startQueue(fresh); }
return tracks.length;
}
/** Чем пожертвовал последний обход/скан (диагностика «файла нет»). */
export function scanReport() {
return {
skipped: scanSkipped.slice(),
ignored: scanIgnored.slice(),
collisions: scanCollisions.slice(),
byMime: scanByMime,
audio: webFiles.size,
images: webImages.size,
};
}
export async function pickAndScan() {
try {
const picked = await pickFolder(); if (!picked) return;
const n = await scan(picked);
if (n) toast(t('toast.folderPicked', { name: picked.name, n }), 'success');
} catch (e) {
console.error('[FS] pickAndScan', e);
if (e && e.code === 'nativeMissing') toast(t('toast.nativeMissing'), 'warning');
else store.setScan({ status: 'error', error: String(e && e.message || e) });
}
}
export async function rescan() {
const source = store.get().library.source;
if (!source) return pickAndScan();
if (source.kind === 'web' && dirHandle) {
try {
let perm = await dirHandle.queryPermission({ mode: 'readwrite' });
if (perm !== 'granted') perm = await dirHandle.requestPermission({ mode: 'readwrite' });
if (perm !== 'granted') { toast(t('player.needRescan'), 'warning'); return; }
const entries = await walkHandle(dirHandle);
webFiles = new Map(entries.map(e => [e.path, e.file]));
markRestored(); needsRescan = false;
const n = await scan({ entries, name: dirHandle.name, kind: 'web' });
if (n) toast(t('toast.folderPicked', { name: dirHandle.name, n }), 'success');
return;
} catch (e) { console.warn('[FS] rescan', e); }
}
if (source.kind === 'native' && safTree) {
try {
const entries = await walkSaf(safTree);
const n = await scan({ entries, name: source.name, kind: 'native' });
if (n) toast(t('toast.folderPicked', { name: source.name, n }), 'success');
return;
} catch (e) { console.warn('[FS] SAF rescan', e); }
}
if (source.kind === 'native' && !safTree) {
try {
const picked = await nativePickFiles();
const n = await scan(picked);
if (n) toast(t('toast.folderPicked', { name: picked.name, n }), 'success');
return;
} catch (e) {
console.warn('[FS] files rescan', e);
if (e && e.code === 'nativeMissing') { toast(t('toast.nativeMissing'), 'warning'); return; }
}
}
return pickAndScan();
}
export function getFile(track) { return webFiles.get(track.path) || null; }
export function nativeUrl(track) {
const p = track.uri || track.path;
return window.Capacitor && window.Capacitor.convertFileSrc ? window.Capacitor.convertFileSrc(p) : p;
}
export async function playableUrl(track) {
if (track.source === 'native') { await ready(); return nativeUrl(track); }
await ready();
let file = getFile(track);
if (!file) file = await refreshWebFile(track);
if (!file) { const e = new Error('needRescan'); e.code = 'needRescan'; throw e; }
return URL.createObjectURL(file);
}
/* opts.head — прочитать только первые N байт. */
export async function readBytes(track, opts = {}) {
const head = opts.head > 0 ? opts.head : 0;
await ready();
if (track.source === 'native') {
const SS = capPlugin('ScopedStorage');
if (head && SS && track.uri && typeof SS.readFile === 'function') {
try {
const r = await SS.readFile({ uri: track.uri, offset: 0, length: head });
if (r && r.data) return b64ToBytes(r.data);
} catch (e) { console.warn('[FS] SAF partial read', e && e.message); }
}
try {
const res = await fetch(nativeUrl(track));
if (res.ok) {
const full = new Uint8Array(await res.arrayBuffer());
return head ? full.subarray(0, head) : full;
}
console.warn('[FS] fetch bytes HTTP', res.status);
} catch (e) { console.warn('[FS] fetch bytes', e && e.message); }
if (SS && track.uri && typeof SS.readFile === 'function') {
try {
const res = await SS.readFile({ uri: track.uri });
const b = b64ToBytes(res.data);
return head ? b.subarray(0, head) : b;
} catch (e) { console.warn('[FS] SAF readFile', e && e.message); }
}
const FS = capPlugin('Filesystem'); if (!FS) throw new Error('Filesystem plugin missing');
const res = await FS.readFile({ path: track.uri || track.path });
const b = b64ToBytes(res.data);
return head ? b.subarray(0, head) : b;
}
let file = getFile(track);
if (!file) file = await refreshWebFile(track);
if (!file) { const e = new Error('needRescan'); e.code = 'needRescan'; throw e; }
try {
return await readSlice(file, head);
} catch (e) {
if (!isStaleState(e)) throw e;
console.warn('[FS] снимок File устарел, перечитываю с диска:', track.name, e && e.message);
const nf = await refreshWebFile(track);
if (!nf) { const er = new Error('needRescan'); er.code = 'needRescan'; throw er; }
return readSlice(nf, head);
}
}
export async function overwrite(track, bytes) {
await ready();
const blob = new Blob([bytes], { type: mimeFor(track.ext) });
if (track.source === 'native') {
const SS = capPlugin('ScopedStorage');
if (SS && track.uri && typeof SS.writeFile === 'function') {
await SS.writeFile({ uri: track.uri, data: bytesToB64(bytes) });
store.upsertTracks([{ id: track.id, size: bytes.byteLength, mtime: Date.now() }]);
await db.tracks.putMany([store.findTrack(track.id)]);
console.log('[FS] оригинал перезаписан:', track.name);
return true;
}
throw unsupported('overwriteUnsupported');
}
if (track.source === 'web' && dirHandle) {
let perm = await dirHandle.queryPermission({ mode: 'readwrite' });
if (perm !== 'granted') perm = await dirHandle.requestPermission({ mode: 'readwrite' });
if (perm !== 'granted') throw unsupported('overwriteUnsupported');
const name = fileNameOf(track.path);
let done = false, lastErr = null;
/* Три стратегии с ПЕРЕ-получением хэндла: устаревшее состояние
живёт на старом хэндле/снимке, свежий lookup его не наследует. */
for (let attempt = 0; attempt < 3 && !done; attempt++) {
try {
let fh;
if (attempt === 0) {
fh = await resolveFileHandle(track.path);
} else if (attempt === 1) {
fh = await resolveFileHandle(track.path, { create: true });
} else {
const parent = await parentOf(track.path);
try { await parent.removeEntry(name); } catch (_) { /* записи могло не быть */ }
fh = await parent.getFileHandle(name, { create: true });
}
await writeBlobToHandle(fh, blob);
done = true;
/* Снимок с диска, а не in-memory: следующий read не устареет. */
let nf = null;
try { nf = await fh.getFile(); } catch (_) { nf = null; }
if (!nf) nf = new File([bytes], track.name, { type: mimeFor(track.ext), lastModified: Date.now() });
webFiles.set(track.path, nf);
store.upsertTracks([{ id: track.id, size: blob.size, mtime: nf.lastModified || Date.now() }]);
await db.tracks.putMany([store.findTrack(track.id)]);
console.log('[FS] оригинал перезаписан:', track.name, blob.size, 'Б', attempt ? `(стратегия ${attempt + 1})` : '');
} catch (e) {
lastErr = e;
if (!isStaleState(e)) throw e;
console.warn(`[FS] устаревшее состояние FS-хэндла (попытка ${attempt + 1}/3):`, e && e.message);
}
}
if (!done) {
console.error('[FS] overwrite не удалось после повторов:', lastErr && lastErr.message);
throw unsupported('overwriteUnsupported');
}
return true;
}
throw unsupported('overwriteUnsupported');
}
/**
* Переименование САМОГО файла на диске.
* native: SAF renameDocument (возвращает новый uri).
* web: запись нового файла + удаление старого (FS Access без move()).
*/
export async function rename(track, newName, bytes = null) {
const clean = String(newName || '').trim();
if (!clean || clean === track.name) return store.findTrack(track.id) || track;
await ready();
const kind = track.source;
const dir = track.path.includes('/') ? track.path.slice(0, track.path.lastIndexOf('/')) : '';
const newPath = dir ? dir + '/' + clean : clean;
let newUri = track.uri || null;
console.log('[FS] переименование:', track.name, '→', clean);
if (kind === 'native') {
const SS = capPlugin('ScopedStorage');
if (!SS || typeof SS.renameFile !== 'function' || !track.uri) throw unsupported('renameUnsupported');
const res = await SS.renameFile({ uri: track.uri, name: clean });
newUri = (res && res.uri) || track.uri;
} else if (kind === 'web' && dirHandle) {
let perm = await dirHandle.queryPermission({ mode: 'readwrite' });
if (perm !== 'granted') perm = await dirHandle.requestPermission({ mode: 'readwrite' });
if (perm !== 'granted') throw unsupported('renameUnsupported');
const parent = await parentOf(track.path);
let data = bytes;
if (!data) {
let f = getFile(track);
if (!f) f = await refreshWebFile(track);
if (!f) { const e = new Error('needRescan'); e.code = 'needRescan'; throw e; }
try { data = new Uint8Array(await f.arrayBuffer()); }
catch (e) {
if (!isStaleState(e)) throw e;
const nf = await refreshWebFile(track);
if (!nf) { const er = new Error('needRescan'); er.code = 'needRescan'; throw er; }
data = new Uint8Array(await nf.arrayBuffer());
}
}
const blob = new Blob([data], { type: mimeFor(track.ext) });
const writeNew = async () => {
const fh = await parent.getFileHandle(clean, { create: true });
await writeBlobToHandle(fh, blob);
return fh;
};
let fh;
try {
fh = await writeNew();
} catch (e) {
if (!isStaleState(e)) throw e;
console.warn('[FS] rename: устаревшее состояние, пересоздаю запись:', e && e.message);
try { await parent.removeEntry(clean); } catch (_) { /* noop */ }
fh = await writeNew();
}
const nf = await fh.getFile();
try { await parent.removeEntry(track.name); } catch (e) { console.warn('[FS] старый файл не удалён после переименования', e && e.message); }
webFiles.delete(track.path);
webFiles.set(newPath, nf);
} else {
throw unsupported('renameUnsupported');
}
const oldId = track.id;
const newId = hashId(kind + ':' + newPath);
const base = store.findTrack(oldId) || track;
const next = { ...base, id: newId, name: clean, path: newPath, uri: newUri };
await db.tracks.delete(oldId);
store.replaceTrack(oldId, next);
await db.tracks.putMany([store.findTrack(newId) || next]);
try {
const { default: collectionService } = await import('./collectionService.js');
await collectionService.replaceTrackId(oldId, newId);
} catch (e) { console.warn('[FS] перенос коллекций после переименования', e && e.message); }
console.log('[FS] переименование выполнено:', newPath, 'id', oldId, '→', newId);
return store.findTrack(newId) || next;
}
export async function saveToFolder(name, blob) {
await ready();
const SS = capPlugin('ScopedStorage');
if (!safTree || !SS || typeof SS.createFile !== 'function') { const e = new Error('noSafTree'); e.code = 'noSafTree'; throw e; }
const data = bytesToB64(await blobToBytes(blob));
const res = await SS.createFile({ treeUri: safTree, name, mimeType: blob.type || 'application/octet-stream', data });
console.log('[FS] новый файл в папке:', res && res.name);
return res;
}
export async function exportBlob(name, blob) {
if (isNative()) {
const FS = capPlugin('Filesystem'), Share = capPlugin('Share');
if (!FS) { const e = new Error('Filesystem plugin missing'); e.code = 'nativeMissing'; throw e; }
const b64 = bytesToB64(await blobToBytes(blob));
const w = await FS.writeFile({ path: name, data: b64, directory: 'CACHE' });
if (Share) await Share.share({ title: name, url: w.uri, dialogTitle: name });
return;
}
const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
export function isNeedsRescan() { return needsRescan; }
/* ---------- Реестр картинок-аватаров ---------- */
export function imageEntries() {
const out = [];
for (const [path, file] of webImages) out.push({ name: file.name, path, file, mtime: file.lastModified || 0, source: 'web' });
for (const e of safImages) out.push(e);
return out;
}
export async function refreshImageIndex() {
await ready();
const source = store.get().library.source;
if (!source) return imageEntries().length;
try {
if (source.kind === 'web' && dirHandle) await walkHandle(dirHandle);
else if (source.kind === 'native' && safTree) await walkSaf(safTree);
} catch (e) { console.warn('[FS] refreshImageIndex', e && e.message); }
return imageEntries().length;
}
export async function imageBlob(entry) {
if (!entry) return null;
if (entry.file) return entry.file;
const bytes = await readBytes(entry);
if (!bytes || !bytes.length) return null;
return new Blob([bytes], { type: imageMime(entry.name) });
}
/* Диагностика «почему файла нет в библиотеке» — из консоли. */
try { window.__ONYX_SCAN__ = { report: scanReport }; } catch (_) { /* noop */ }
export default {
init, restoreWeb, ready, pickFolder, pickAndScan, rescan, scan, scanReport,
getFile, playableUrl, readBytes, overwrite, rename, saveToFolder, exportBlob, isNeedsRescan,
imageEntries, refreshImageIndex, imageBlob
};