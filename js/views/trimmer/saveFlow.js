// js/views/trimmer/saveFlow.js
/* ============================================================
ONYX · Коммит результата обрезки. Два режима, как в редакторе.
ФИКСЫ после первого полевого теста перезаписи:
1) ОБЛОЖКА НЕ ТЕРЯЕТСЯ. Обрезка (-map 0:a) всегда вырезает
attached_pic. Снимок арта берётся ДО записи: сначала из файла,
при неудаче — из кэша (HI, затем SD). План кэша — только put
или none; НИКОГДА delete при неудачном чтении (раньше именно
delete и стирал обложку). В HI кладётся coverPreview из
writeTags — ровно тот JPEG, что ушёл в файл.
2) КОНТЕЙНЕР НЕ ВРЁТ. При смене формата сначала переименование
(web: rename сразу пишет новые байты и удаляет старый файл;
native: renameDocument, затем overwrite переименованного),
и только потом запись — на диске не бывает файла с чужим
расширением. Если rename недоступен — оригинал НЕ трогаем,
сохраняем копию (warning extCopyFallback). Поле ext патчится
в Store+DB, MIME для overwrite берётся от нового ext.
3) ПЛЕЕР ПЕРЕЧИТЫВАЕТСЯ. После перезаписи player.reloadCurrent()
сбрасывает сигнатуру нативной очереди и клампит позицию.
4) ДЛИТЕЛЬНОСТЬ РЕАЛЬНАЯ. Пробник Audio по результату, а не
арифметика end-start (padding кодеков, округление WAV).
Блокировка: вызывающий держит lock на обрезке, этот пайплайн
берёт свой ПОСЛЕ неё — последовательно, без вложенного withLock.
============================================================ */
import store from '../../store.js';
import db from '../../utils/db.js';
import fileService from '../../services/fileService.js';
import audioService from '../../services/audioService.js';
import tagService from '../../services/tagService.js';
import player from '../../components/player.js';
import { getBlob, getHiBlob } from '../../services/tags/coverCache.js';
import { withLock } from '../../utils/locks.js';
import { audit } from '../../utils/audit.js';
import { trackExt } from '../../utils/helpers.js';

const MIN_VALID_BYTES = 512;
const PROBE_TIMEOUT_MS = 6000;

function isBytes(b) { return (b instanceof Uint8Array) && b.byteLength >= MIN_VALID_BYTES; }

function tagsOf(track) {
return {
title: track.title || '',
artist: track.artist || '',
album: track.album || '',
albumArtist: track.albumArtist || '',
year: track.year || '',
genre: track.genre || '',
track: track.track || '',
comment: track.comment || '',
};
}

/** Арт исходника: файл → кэш (HI/SD). Никогда не бросает. */
async function captureCover(track) {
let blob = null;
try { blob = await tagService.readCoverBlob(track); }
catch (e) { console.warn('[TrimSave] обложка из файла не прочитана:', track.name, e && e.message); }
if (blob && blob.size) return { blob, source: 'file' };
if (track.coverKey) {
try { blob = (await getHiBlob(track.coverKey)) || (await getBlob(track.coverKey)); }
catch (e) { console.warn('[TrimSave] обложка из кэша не прочитана:', e && e.message); }
if (blob && blob.size) {
console.log('[TrimSave] обложка взята из кэша (файл не отдал арт):', track.name);
return { blob, source: 'cache' };
}
}
return { blob: null, source: null };
}

/** Возвращает теги/обложку в обрезанные байты. Отказ = байты как есть + warning. */
async function restoreMeta(bytes, ext, tags, cover) {
try {
const intent = cover ? { mode: 'replace', blob: cover } : { mode: 'keep' };
const res = await audioService.writeTags(bytes, ext, tags, intent, {});
if (res && res.ok && isBytes(res.bytes)) {
return { bytes: res.bytes, coverPreview: res.coverPreview || null, warning: res.warning || null };
}
console.warn('[TrimSave] перенос тегов/обложки отказал:', res && res.reason);
return { bytes, coverPreview: null, warning: 'metaSkipped' };
} catch (e) {
console.warn('[TrimSave] перенос тегов/обложки исключение:', e && e.message);
return { bytes, coverPreview: null, warning: 'metaSkipped' };
}
}

/** Реальная длительность результата (не end-start). 0 = не удалось. */
function probeDuration(blob) {
return new Promise(resolve => {
let url = null, done = false, timer = 0;
const a = new Audio();
a.preload = 'metadata';
const finish = v => {
if (done) return;
done = true;
clearTimeout(timer);
a.onloadedmetadata = null;
a.onerror = null;
try { a.removeAttribute('src'); a.load(); } catch (_) { /* noop */ }
if (url) { try { URL.revokeObjectURL(url); } catch (_) { /* noop */ } }
resolve(Number.isFinite(v) && v > 0 ? v : 0);
};
try { url = URL.createObjectURL(blob); }
catch (_) { resolve(0); return; }
timer = setTimeout(() => finish(0), PROBE_TIMEOUT_MS);
a.onloadedmetadata = () => finish(a.duration);
a.onerror = () => finish(0);
a.src = url;
});
}

async function copyOut(track, name, blob) {
let local = false;
if (track.source === 'native' && typeof fileService.saveToFolder === 'function') {
try { await fileService.saveToFolder(name, blob); local = true; console.log('[TrimSave] копия в папку:', name); }
catch (e) { console.warn('[TrimSave] saveToFolder → Share fallback:', e && e.message); }
}
if (!local) { await fileService.exportBlob(name, blob); console.log('[TrimSave] экспорт через Share:', name); }
if (local && typeof fileService.rescan === 'function') {
fileService.rescan().catch(e => console.warn('[TrimSave] rescan после копии:', e && e.message));
}
return local;
}

/**
* save({track, bytes, ext, mode, name, duration}) →
* {ok, warning, renamed, local, finalTrack, duration}
* Вызывать ПОСЛЕ обрезки, вне вложенного lock.
*/
export function save({ track, bytes, ext, mode, name, duration }) {
if (!track || !track.id || !isBytes(bytes)) {
const e = new Error('writeEmpty'); e.reason = 'writeEmpty';
return Promise.reject(e);
}
const outExt = String(ext || trackExt(track)).toLowerCase();
const fileName = String(name || track.name || ('track.' + outExt));
const fallbackDuration = Math.max(0, Number(duration) || 0);

return withLock(track.id, async () => {
audit('trim.save.start', { id: track.id, mode, ext: outExt, size: bytes.length });

const cover = await captureCover(track);
const tags = tagsOf(track);
const restored = await restoreMeta(bytes, outExt, tags, cover.blob);
bytes = restored.bytes;
let warning = restored.warning;
const blob = audioService.blobFrom(bytes, outExt);

const probed = await probeDuration(blob);
const finalDuration = probed || fallbackDuration;
console.log('[TrimSave] длительность:', finalDuration.toFixed(2), probed ? '(пробник)' : '(расчёт)');

if (mode !== 'overwrite') {
const local = await copyOut(track, fileName, blob);
audit('trim.save.ok', { id: track.id, mode: 'copy', local, warning });
return { ok: true, warning, renamed: false, local, finalTrack: track, duration: finalDuration };
}

const srcExt = trackExt(track);
const extChanged = outExt !== srcExt;
const nameChanged = fileName !== track.name;
let final = track, renamed = false;

if (extChanged) {
/* Смена контейнера: имя/расширение меняем ПЕРВЫМИ.
web rename пишет новые байты и удаляет старый файл;
native renameDocument переименовывает, затем overwrite. */
try {
final = await fileService.rename({ ...track, ext: outExt }, fileName, bytes);
renamed = true;
} catch (e) {
console.warn('[TrimSave] rename перед сменой формата не удался → копия:', e && e.message);
const local = await copyOut(track, fileName, blob);
audit('trim.save.ok', { id: track.id, mode: 'copy-ext', local });
return { ok: true, warning: 'extCopyFallback', renamed: false, local, finalTrack: track, duration: finalDuration };
}
if (track.source === 'native') {
try { await fileService.overwrite({ ...final, ext: outExt }, bytes); }
catch (e) {
if (e && e.code === 'overwriteUnsupported') {
const local = await copyOut(track, fileName, blob);
return { ok: true, warning: 'savedCopyFallback', renamed: true, local, finalTrack: final, duration: finalDuration };
}
throw e;
}
}
} else {
try {
await fileService.overwrite({ ...track, ext: outExt }, bytes);
} catch (e) {
if (e && e.code === 'overwriteUnsupported') {
const local = await copyOut(track, fileName, blob);
audit('trim.save.ok', { id: track.id, mode: 'copy-fallback', local });
return { ok: true, warning: 'savedCopyFallback', renamed: false, local, finalTrack: track, duration: finalDuration };
}
throw e;
}
final = store.findTrack(track.id) || track;
if (nameChanged && typeof fileService.rename === 'function') {
try { final = await fileService.rename(final, fileName, bytes); renamed = true; }
catch (e) {
warning = (e && e.code === 'renameUnsupported') ? 'renameUnsupported' : 'renameFail';
console.warn('[TrimSave] rename:', e && e.message);
}
}
}

/* ext + реальная длительность (mtime/size уже обновил overwrite/rename). */
store.upsertTracks([{ id: final.id, ext: outExt, duration: finalDuration }]);
final = store.findTrack(final.id) || final;
await db.tracks.putMany([store.findTrack(final.id) || final]);

/* Обложка: put при наличии арта, иначе НЕ ТРОГАЕМ кэш. */
const plan = cover.blob
? { action: 'put', blob: restored.coverPreview || cover.blob, oldKey: track.coverKey || null }
: { action: 'none' };
let coverPatch = {};
try { coverPatch = (await tagService.commitCover(final, plan, track)) || {}; }
catch (e) { console.warn('[TrimSave] commitCover:', e && e.message); }
if (Object.keys(coverPatch).length) {
store.upsertTracks([{ id: final.id, ...coverPatch }]);
await db.tracks.putMany([store.findTrack(final.id) || final]);
}

player.invalidateTrackUrl(track.id);
player.invalidateTrackUrl(final.id);
const nowId = store.get().player.currentId;
if (nowId === final.id || nowId === track.id) {
player.reloadCurrent().catch(e => console.warn('[TrimSave] reloadCurrent:', e && e.message));
}

audit('trim.save.ok', { id: final.id, mode: 'overwrite', renamed, extChanged, cover: cover.source, warning });
console.log('[TrimSave] оригинал перезаписан:', final.name, outExt, finalDuration.toFixed(2), 'с', warning || 'без предупреждений');
return { ok: true, warning, renamed, local: true, finalTrack: store.findTrack(final.id) || final, duration: finalDuration };
});
}

// TODO: Future Enhancement — атомарный overwrite (temp → rename) в fileService.
export default { save };