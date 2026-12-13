// js/services/fileService.js
/* ============================================================
ONYX · Файловый сервис.
ОПТИМИЗАЦИЯ: readBytes(track,{head}) — частичное чтение через SAF;
mtime из modifiedAt; SAF-first без тихих fallback.
НОВОЕ: rename(track, newName, bytes) — настоящее переименование
файла (Android: DocumentsContract.renameDocument; web: запись
нового + удаление старого) с переносом id в индексе, IndexedDB,
коллекциях и очереди плеера.
============================================================ */
import db from '../utils/db.js';
import store from '../store.js';
import { hashId, isAudio, baseName, extOf, isNative, capPlugin } from '../utils/helpers.js';
import { mimeFor } from '../utils/loader.js';
import { toast } from '../components/modal.js';
import { t } from '../utils/strings.js';

const CAP = 5000;
let webFiles = new Map(), dirHandle = null, safTree = null, needsRescan = false;

function bytesToB64(u8) { let bin = ''; const CH = 0x8000; for (let i = 0; i < u8.length; i += CH) bin += String.fromCharCode.apply(null, u8.subarray(i, i + CH)); return btoa(bin); }
function b64ToBytes(b64) { const bin = atob(b64); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return u8; }

export async function init() {
try { dirHandle = (await db.kv.get('dirHandle')) || null; } catch (e) { console.warn('[FS] dirHandle', e); }
try { safTree = (await db.kv.get('safTree')) || null; } catch (e) { console.warn('[FS] safTree', e); }
}

export async function restoreWeb() {
const source = store.get().library.source;
if (!source) return;
if (source.kind === 'web') {
if (!dirHandle) { needsRescan = true; return; }
try {
let perm = await dirHandle.queryPermission({ mode: 'readwrite' });
if (perm !== 'granted') perm = await dirHandle.queryPermission({ mode: 'read' });
if (perm === 'granted') {
const entries = await walkHandle(dirHandle);
webFiles = new Map(entries.map(e => [e.path, e.file]));
console.log(`[FS] web-доступ восстановлен: ${webFiles.size}`);
} else needsRescan = true;
} catch (e) { console.warn('[FS] restoreWeb', e); needsRescan = true; }
} else if (source.kind === 'native' && safTree) {
try {
const SS = capPlugin('ScopedStorage');
if (SS && typeof SS.listFiles === 'function') {
await SS.listFiles({ uri: safTree });
console.log('[FS] SAF-дерево доступно:', source.name);
} else needsRescan = true;
} catch (e) { console.warn('[FS] SAF restore', e); needsRescan = true; }
}
}

async function walkHandle(handle) {
const out = [];
async function walk(dir, prefix) {
for await (const entry of dir.values()) {
if (out.length >= CAP) return;
const path = prefix ? prefix + '/' + entry.name : entry.name;
if (entry.kind === 'directory') await walk(entry, path);
else if (isAudio(entry.name)) { try { out.push({ path, file: await entry.getFile() }); } catch (e) { console.warn('[FS] getFile', path, e); } }
}
}
await walk(handle, '');
return out;
}
function normFiles(res) { return (res && (res.files || res.entries)) || (Array.isArray(res) ? res : []); }
function isDir(f) { return f.type === 'directory' || f.isDirectory === true || f.mime === 'vnd.android.document/directory'; }

async function walkSaf(treeUri) {
const SS = capPlugin('ScopedStorage');
if (!SS || typeof SS.listFiles !== 'function') { const e = new Error('safMissing'); e.code = 'nativeMissing'; throw e; }
const out = [];
const t0 = performance.now();
async function walk(uri, prefix) {
let res;
try { res = await SS.listFiles({ uri }); } catch (e) { console.warn('[FS] SAF listFiles', uri, e && e.message); return; }
const dirs = [];
for (const f of normFiles(res)) {
if (out.length >= CAP) return;
const name = f.name || decodeURIComponent(String(f.uri).split('/').pop() || '');
const path = prefix ? prefix + '/' + name : name;
if (isDir(f)) dirs.push({ uri: f.uri, path });
else if (isAudio(name)) out.push({ path, name, size: f.size || 0, mtime: f.lastModified || f.mtime || 0, uri: f.uri, native: true });
}
for (const d of dirs) { if (out.length >= CAP) break; await walk(d.uri, d.path); }
}
await walk(treeUri, '');
console.log(`[FS] SAF-обход: ${out.length} файлов за ${Math.round(performance.now() - t0)} мс`);
return out;
}

function inputPick() {
return new Promise(resolve => {
const input = document.createElement('input');
input.type = 'file'; input.multiple = true; input.setAttribute('webkitdirectory', ''); input.style.display = 'none';
document.body.appendChild(input);
input.addEventListener('change', () => {
const files = Array.from(input.files || []).filter(f => isAudio(f.name));
const first = input.files && input.files[0];
const name = first && first.webkitRelativePath ? first.webkitRelativePath.split('/')[0] : 'Music';
const entries = files.map(f => ({ path: f.webkitRelativePath || f.name, file: f }));
input.remove(); resolve({ entries, name, kind: 'web' });
}, { once: true });
input.addEventListener('cancel', () => { input.remove(); resolve(null); }, { once: true });
input.click();
});
}

async function nativePickFiles() {
const FilePicker = capPlugin('FilePicker');
if (!FilePicker) { const e = new Error('nativeMissing'); e.code = 'nativeMissing'; throw e; }
const res = await FilePicker.pickFiles({ types: ['audio/*'], multiple: true, readData: false });
const entries = (res.files || []).filter(f => isAudio(f.name)).map(f => ({
path: f.path || f.uri || f.name, name: f.name, size: f.size || 0,
mtime: f.modifiedAt || f.mtime || 0, uri: f.path || f.uri, native: true
}));
const SS = capPlugin('ScopedStorage');
if (SS && typeof SS.persistPermissions === 'function' && entries.length) {
try { await SS.persistPermissions({ uris: entries.map(e => e.uri) }); }
catch (e) { console.warn('[FS] persistPermissions', e && e.message); }
}
console.log(`[FS] FilePicker: выбрано ${entries.length}`);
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
webFiles = new Map(entries.map(e => [e.path, e.file])); needsRescan = false;
return { entries, name: handle.name, kind: 'web' };
} catch (e) { if (e && e.name === 'AbortError') return null; console.warn('[FS] fallback', e); }
}
const picked = await inputPick(); if (!picked) return null;
webFiles = new Map(picked.entries.map(e => [e.path, e.file])); needsRescan = false;
return picked;
}

export async function scan(picked) {
const { entries, name, kind } = picked;
if (!entries.length) { toast(t('toast.scanEmpty'), 'warning'); return 0; }
if (entries.length >= CAP) toast(t('toast.scanCap'), 'warning');
store.setScan({ status: 'scanning', total: entries.length, done: 0, error: null });
const old = new Map(store.get().library.tracks.map(tr => [tr.id, tr]));
const tracks = [], fresh = [];
for (const e of entries) {
const file = e.file, size = file ? file.size : e.size, mtime = file ? file.lastModified : e.mtime;
const id = hashId(kind + ':' + e.path), prev = old.get(id);
const unchanged = prev && prev.size === size && prev.mtime === mtime;
const track = unchanged ? { ...prev, uri: e.uri || prev.uri } : {
id, path: e.path, name: file ? file.name : e.name, ext: extOf(e.name || e.path), size, mtime, source: kind,
title: baseName(file ? file.name : e.name), artist: '', album: '', year: '', genre: '', duration: 0, coverKey: null, addedAt: Date.now(), uri: e.uri || null
};
tracks.push(track); if (!unchanged) fresh.push(track);
}
store.setTracks(tracks, { kind, name });
await db.tracks.clear(); await db.tracks.putMany(tracks); await db.kv.set('source', { kind, name });
store.setScan({ status: 'idle', done: entries.length });
if (fresh.length) { const ts = await import('./tagService.js'); ts.startQueue(fresh); }
return tracks.length;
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
webFiles = new Map(entries.map(e => [e.path, e.file])); needsRescan = false;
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
if (track.source === 'native') return nativeUrl(track);
const file = getFile(track); if (!file) { const e = new Error('needRescan'); e.code = 'needRescan'; throw e; }
return URL.createObjectURL(file);
}
/* opts.head — прочитать только первые N байт. */
export async function readBytes(track, opts = {}) {
const head = opts.head > 0 ? opts.head : 0;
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
const file = getFile(track); if (!file) { const e = new Error('needRescan'); e.code = 'needRescan'; throw e; }
const slice = head ? file.slice(0, head) : file;
return new Uint8Array(await slice.arrayBuffer());
}

async function resolveFileHandle(path) {
const parts = path.split('/').filter(Boolean);
let dir = dirHandle;
for (let i = 0; i < parts.length - 1; i++) dir = await dir.getDirectoryHandle(parts[i]);
return dir.getFileHandle(parts[parts.length - 1]);
}

export async function overwrite(track, bytes) {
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
const e = new Error('overwriteUnsupported'); e.code = 'overwriteUnsupported'; throw e;
}
if (track.source === 'web' && dirHandle) {
let perm = await dirHandle.queryPermission({ mode: 'readwrite' });
if (perm !== 'granted') perm = await dirHandle.requestPermission({ mode: 'readwrite' });
if (perm !== 'granted') { const e = new Error('overwriteUnsupported'); e.code = 'overwriteUnsupported'; throw e; }
const fh = await resolveFileHandle(track.path);
const w = await fh.createWritable(); await w.write(blob); await w.close();
const nf = new File([bytes], track.name, { type: mimeFor(track.ext), lastModified: Date.now() });
webFiles.set(track.path, nf);
store.upsertTracks([{ id: track.id, size: blob.size, mtime: nf.lastModified }]);
await db.tracks.putMany([store.findTrack(track.id)]);
return true;
}
const e = new Error('overwriteUnsupported'); e.code = 'overwriteUnsupported'; throw e;
}

/**
 * Переименование САМОГО файла на диске.
 * native: SAF renameDocument (возвращает новый uri).
 * web: запись нового файла + удаление старого (FS Access без move()).
 * После успеха переносит id (hash от пути) в Store/IndexedDB/коллекциях.
 * bytes — уже обработанные байты (web пишет их сразу, без повторного чтения).
 * Бросает { code:'renameUnsupported' }, если источник не позволяет переименование.
 */
export async function rename(track, newName, bytes = null) {
const clean = String(newName || '').trim();
if (!clean || clean === track.name) return store.findTrack(track.id) || track;
const kind = track.source;
const dir = track.path.includes('/') ? track.path.slice(0, track.path.lastIndexOf('/')) : '';
const newPath = dir ? dir + '/' + clean : clean;
let newUri = track.uri || null;

console.log('[FS] переименование:', track.name, '→', clean);

if (kind === 'native') {
const SS = capPlugin('ScopedStorage');
if (!SS || typeof SS.renameFile !== 'function' || !track.uri) {
const e = new Error('renameUnsupported'); e.code = 'renameUnsupported'; throw e;
}
const res = await SS.renameFile({ uri: track.uri, name: clean });
newUri = (res && res.uri) || track.uri;
} else if (kind === 'web' && dirHandle) {
let perm = await dirHandle.queryPermission({ mode: 'readwrite' });
if (perm !== 'granted') perm = await dirHandle.requestPermission({ mode: 'readwrite' });
if (perm !== 'granted') { const e = new Error('renameUnsupported'); e.code = 'renameUnsupported'; throw e; }
const parts = track.path.split('/').filter(Boolean);
let parent = dirHandle;
for (let i = 0; i < parts.length - 1; i++) parent = await parent.getDirectoryHandle(parts[i]);
let data = bytes;
if (!data) {
const f = getFile(track);
if (!f) { const e = new Error('needRescan'); e.code = 'needRescan'; throw e; }
data = new Uint8Array(await f.arrayBuffer());
}
const fh = await parent.getFileHandle(clean, { create: true });
const w = await fh.createWritable();
await w.write(new Blob([data], { type: mimeFor(track.ext) }));
await w.close();
const nf = await fh.getFile();
try { await parent.removeEntry(track.name); } catch (e) { console.warn('[FS] старый файл не удалён после переименования', e && e.message); }
webFiles.delete(track.path);
webFiles.set(newPath, nf);
} else {
const e = new Error('renameUnsupported'); e.code = 'renameUnsupported'; throw e;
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
const SS = capPlugin('ScopedStorage');
if (!safTree || !SS || typeof SS.createFile !== 'function') { const e = new Error('noSafTree'); e.code = 'noSafTree'; throw e; }
const data = bytesToB64(new Uint8Array(await blob.arrayBuffer()));
const res = await SS.createFile({ treeUri: safTree, name, mimeType: blob.type || 'application/octet-stream', data });
console.log('[FS] новый файл в папке:', res && res.name);
return res;
}

export async function exportBlob(name, blob) {
if (isNative()) {
const FS = capPlugin('Filesystem'), Share = capPlugin('Share');
if (!FS) { const e = new Error('Filesystem plugin missing'); e.code = 'nativeMissing'; throw e; }
const b64 = bytesToB64(new Uint8Array(await blob.arrayBuffer()));
const w = await FS.writeFile({ path: name, data: b64, directory: 'CACHE' });
if (Share) await Share.share({ title: name, url: w.uri, dialogTitle: name });
return;
}
const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function isNeedsRescan() { return needsRescan; }
export default { init, restoreWeb, pickFolder, pickAndScan, rescan, scan, getFile, playableUrl, readBytes, overwrite, rename, saveToFolder, exportBlob, isNeedsRescan };