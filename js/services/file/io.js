// js/services/file/io.js
/* ============================================================
ONYX · Файловый сервис · ЧТЕНИЕ И ЗАПИСЬ ФАЙЛОВ.
Выделено из services/fileService.js без изменения поведения.
· getFile — снимок File из реестра S.webFiles (синхронно, для
tagReader/обложек);
· playableUrl — native: convertFileSrc; web: objectURL снимка
(устаревший кэш лечится refreshWebFile, иначе needRescan);
· readBytes — opts.head читает только голову (теги/анализ);
native-цепочка: SAF partial → fetch → SAF full → Filesystem;
· overwrite — три стратегии с ПЕРЕ-получением хэндла: устаревшее
состояние живёт на СТАРОМ хэндле/снимке, свежий lookup его не
наследует. После записи снимок берётся с диска, а не in-memory;
· rename — native: SAF renameDocument (новый uri); web: запись
нового файла + удаление старого (FS Access без move()).
Перенос id в Store/IndexedDB, ссылок коллекций и ЦВЕТА трека —
здесь же.
ИЗМЕНЕНО (B-fix): ПОТЕРЯ РУЧНОГО ЦВЕТА ПРИ ПЕРЕИМЕНОВАНИИ.
trackColorService ключует цвета по относительному пути и
экспортирует replaceTrackId(oldId,newId,oldPath,newPath), но
вызовов у него не было: после rename запись оставалась под
СТАРЫМ путём, entryOf(newTrack) не находил её — ручной цвет
терялся, auto пересчитывался заново. Теперь rename зовёт хук:
· динамический импорт '../trackColorService.js' — тот же паттерн,
что у collectionService (статический импорт создал бы цикл
io → trackColorService → fileService → io);
· init() перед remap: если сервис ещё не загружался (пользователь
переименовал до первого захода в редактор/плеер/цвета), сайдкар
догружается и запись переезжает; init идемпотентен и не бросает,
ready() внутри rename уже разрешён — deadlock невозможен;
· отдельный try/catch: отказ цвета НЕ ломает переименование и
перенос коллекций; kv-зеркало цветов обновится даже без доступа
к папке (schedulePersist пишет kv всегда).
ИНВАРИАНТЫ:
· состояние только через S (никаких локальных `let dirHandle`);
· динамический импорт коллекций — '../collectionService.js'
(модуль лежит на уровень глубже; промах был бы ТИХИМ под try/catch).
============================================================ */
import { S } from './state.js';
import { ready } from './access.js';
import { resolveFileHandle, parentOf, writeBlobToHandle, refreshWebFile, readSlice } from './webFs.js';
import { nativeUrl } from './safFs.js';
import { isStaleState, unsupported, fileNameOf } from './util.js';
import db from '../../utils/db.js';
import store from '../../store.js';
import { hashId, capPlugin } from '../../utils/helpers.js';
import { bytesToB64, b64ToBytes } from '../../utils/bytes.js';
import { mimeFor } from '../../utils/loader.js';

/** Снимок File из реестра (web). null — папка ещё не восстановлена. */
export function getFile(track) { return S.webFiles.get(track.path) || null; }

/** URL для <audio>/fetch. Бросает needRescan, если снимка нет. */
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

/** Перезапись оригинала. Отказ — Error.code='overwriteUnsupported'. */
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
if (track.source === 'web' && S.dirHandle) {
let perm = await S.dirHandle.queryPermission({ mode: 'readwrite' });
if (perm !== 'granted') perm = await S.dirHandle.requestPermission({ mode: 'readwrite' });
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
S.webFiles.set(track.path, nf);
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
* Перенос id: Store.replaceTrack + IndexedDB + ссылки коллекций
* + цвет трека (B-fix: ключ цветов = путь, запись переезжает).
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
} else if (kind === 'web' && S.dirHandle) {
let perm = await S.dirHandle.queryPermission({ mode: 'readwrite' });
if (perm !== 'granted') perm = await S.dirHandle.requestPermission({ mode: 'readwrite' });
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
S.webFiles.delete(track.path);
S.webFiles.set(newPath, nf);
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
/* Путь на уровень вверх: модуль переехал в services/file/. */
const { default: collectionService } = await import('../collectionService.js');
await collectionService.replaceTrackId(oldId, newId);
} catch (e) { console.warn('[FS] перенос коллекций после переименования', e && e.message); }
try {
/* B-fix: цвет трека ключуется по пути — переносим запись сайдкара.
Динамический импорт по образцу collectionService (без цикла).
init() догружает сайдкар при «холодном» rename; ready() уже
разрешён выше, повторного ожидания доступа нет. */
const { default: trackColorService } = await import('../trackColorService.js');
await trackColorService.init();
trackColorService.replaceTrackId(oldId, newId, track.path, newPath);
} catch (e) { console.warn('[FS] перенос цвета после переименования', e && e.message); }
console.log('[FS] переименование выполнено:', newPath, 'id', oldId, '→', newId);
return store.findTrack(newId) || next;
}

export default { getFile, playableUrl, readBytes, overwrite, rename };