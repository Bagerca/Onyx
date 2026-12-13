// js/services/tagService.js
/* ============================================================
ONYX · Теги, обложки, фон.
ОПТИМИЗАЦИЯ:
· Сканирование: getMetadataBatch — ОДИН вызов моста на батч,
один переиспользуемый MediaMetadataRetriever, БЕЗ обложек.
· Обложки — лениво (ensureCover) для видимых строк.
· Патчи накапливаются тихо и публикуются раз в ~400 мс.
· backdropUrl: миниатюра 48px для фона плеера.
УСИЛЕНИЕ ensureCover:
· если retriever не вернул picture — JS-fallback (jsmediatags);
· транзиентная ошибка НЕ блокирует повтор навсегда;
· найденный coverKey персистится в db.tracks (переживает перезапуск);
· пропавший из кэша blob (LRU-эвикция) извлекается заново.
============================================================ */
import db from '../utils/db.js';
import store from '../store.js';
import perf from '../utils/perf.js';
import { loadScript, downscaleImage, sleep, capPlugin } from '../utils/helpers.js';
import { parseArtistString, splitAlbums, composeArtist, composeAlbums } from '../utils/credits.js';
import { toast } from '../components/modal.js';
import { t } from '../utils/strings.js';
import fileService from './fileService.js';
import audioService from './audioService.js';

let lib = null;
const TAG_HEAD_BYTES = 1024 * 1024;

export function ensureLib() {
if (!lib) lib = loadScript(
['js/vendor/jsmediatags.min.js', 'https://cdn.jsdelivr.net/npm/jsmediatags@3.9.7/dist/jsmediatags.min.js'],
'jsmediatags'
);
return lib;
}

const urlCache = new Map();
const coverTried = new Set();
const bdCache = new Map();

function pushUrl(key, url) {
urlCache.set(key, url);
if (urlCache.size > 160) {
const first = urlCache.keys().next().value;
const u = urlCache.get(first);
if (u) URL.revokeObjectURL(u);
urlCache.delete(first);
bdCache.delete(first);
}
}

export async function coverUrl(track) {
if (!track || !track.coverKey) return null;
if (urlCache.has(track.coverKey)) return urlCache.get(track.coverKey);
try {
const rec = await db.covers.get(track.coverKey);
if (!rec || !rec.blob) return null;
const url = URL.createObjectURL(rec.blob);
pushUrl(track.coverKey, url);
return url;
} catch (e) { console.warn('[Tags] coverUrl', e); return null; }
}

/* Персист трека после нахождения обложки: coverKey переживает перезапуск. */
async function persistTrack(id) {
try {
const fresh = store.findTrack(id);
if (fresh) await db.tracks.putMany([fresh]);
} catch (e) { console.warn('[Tags] persist coverKey', e && e.message); }
}

/* Ленивая обложка: coverKey нет (или blob пропал) — достаём из файла.
   Нативный retriever → JS-fallback. Однозначный результат кэшируется
   в coverTried; транзиентная ошибка — нет (повтор при следующем показе). */
export async function ensureCover(track) {
if (!track) return null;
if (track.coverKey) {
const cached = await coverUrl(track);
if (cached) return cached;
// Ключ есть, но blob пропал из кэша (LRU) — разрешаем повторное извлечение.
coverTried.delete(track.id);
}
if (coverTried.has(track.id)) return null;

// 1) Быстрый нативный путь (APK): MediaMetadataRetriever.embeddedPicture.
if (track.source === 'native' && track.uri) {
const SS = capPlugin('ScopedStorage');
if (SS && typeof SS.getMetadata === 'function') {
try {
const m = await SS.getMetadata({ uri: track.uri, picture: true });
if (m && m.picture) {
const raw = b64ToBlob(m.picture, m.pictureMime);
const small = await downscaleImage(raw, 300);
const key = track.id + ':' + (track.mtime || 0);
await db.covers.put(key, small);
store.patchTracks([{ id: track.id, coverKey: key }]);
track.coverKey = key;
coverTried.add(track.id);
await persistTrack(track.id);
const url = URL.createObjectURL(small);
pushUrl(key, url);
return url;
}
console.log('[Tags] retriever без обложки — JS-fallback:', track.name);
} catch (e) {
console.warn('[Tags] getMetadata(picture):', track.name, e && e.message);
// не блокируем повтор: падаем в JS-fallback ниже
}
}
}

// 2) JS-fallback через существующий ридер тегов (голова файла → целиком).
try {
const patch = await readOneJs(track);
coverTried.add(track.id);
if (patch && patch.coverKey) {
store.patchTracks([patch]);
track.coverKey = patch.coverKey;
await persistTrack(track.id);
return coverUrl(track);
}
return null;
} catch (e) {
console.warn('[Tags] ensureCover JS:', track.name, e && (e.type || e.message));
return null;
}
}

/* Фон плеера: крошечная копия обложки. Растяжение = бесплатное размытие. */
export async function backdropUrl(track) {
if (!track) return null;
const key = track.coverKey;
if (!key) { const u = await ensureCover(track); return u ? { url: u, prebaked: false } : null; }
if (bdCache.has(key)) return bdCache.get(key);
try {
const bdKey = 'bd:' + key;
let rec = await db.covers.get(bdKey);
if (!rec || !rec.blob) {
const src = await db.covers.get(key);
if (!src || !src.blob) { const u = await coverUrl(track); return u ? { url: u, prebaked: false } : null; }
const tiny = await downscaleImage(src.blob, 48);
await db.covers.put(bdKey, tiny);
rec = { blob: tiny };
}
const url = URL.createObjectURL(rec.blob);
const res = { url, prebaked: true };
bdCache.set(key, res);
pushUrl(bdKey, url);
return res;
} catch (e) {
console.warn('[Tags] backdropUrl', e);
const u = await coverUrl(track);
return u ? { url: u, prebaked: false } : null;
}
}

export function invalidateCovers() {
for (const u of urlCache.values()) if (u) URL.revokeObjectURL(u);
urlCache.clear(); bdCache.clear(); coverTried.clear();
}

function b64ToBlob(b64, mime) {
const bin = atob(b64); const u8 = new Uint8Array(bin.length);
for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
return new Blob([u8], { type: mime || 'image/jpeg' });
}

function creditsPatch(patch, track) {
const parsed = parseArtistString(patch.artist || track.artist || '');
patch.artists = parsed.artists;
patch.featured = parsed.featured;
patch.albums = splitAlbums(patch.album || track.album || '');
return patch;
}

async function readTagsFromBlob(track, blob) {
const jsmediatags = await ensureLib();
const tags = await new Promise((resolve, reject) => {
try { jsmediatags.read(blob, { onSuccess: r => resolve(r.tags || {}), onError: e => reject(e) }); }
catch (e) { reject(e); }
});
const patch = { id: track.id };
if (tags.title) patch.title = tags.title;
if (tags.artist) patch.artist = tags.artist;
if (tags.album) patch.album = tags.album;
if (tags.year) patch.year = String(tags.year);
if (tags.genre) patch.genre = tags.genre;
creditsPatch(patch, track);
if (tags.picture && tags.picture.data && tags.picture.data.length) {
try {
const raw = new Blob([new Uint8Array(tags.picture.data)], { type: tags.picture.format || 'image/jpeg' });
const small = await downscaleImage(raw, 300);
const key = track.id + ':' + track.mtime;
await db.covers.put(key, small); patch.coverKey = key;
} catch (e) { console.warn('[Tags] обложка не обработана', track.name, e); }
}
return patch;
}

/* JS-fallback для одного трека (web-источник или нет нативных метаданных) */
async function readOneJs(track) {
if (track.source === 'native') {
const head = await fileService.readBytes(track, { head: TAG_HEAD_BYTES });
if (!head) return null;
try { return await readTagsFromBlob(track, new Blob([head])); }
catch (e) {
console.warn('[Tags] head не хватило, читаю целиком:', track.name, e && (e.type || e.message));
const full = await fileService.readBytes(track);
if (!full) return null;
return await readTagsFromBlob(track, new Blob([full]));
}
}
const file = fileService.getFile(track);
if (!file) return null;
return await readTagsFromBlob(track, file);
}

function probeDuration(track) {
return new Promise(async resolve => {
const probe = new Audio(); probe.preload = 'metadata';
let url = null, done = false;
const finish = val => {
if (done) return; done = true;
probe.removeAttribute('src'); try { probe.load(); } catch {}
if (url && url.startsWith('blob:')) URL.revokeObjectURL(url);
resolve(val);
};
const timer = setTimeout(() => finish(0), 4000);
probe.onloadedmetadata = () => { clearTimeout(timer); finish(Number.isFinite(probe.duration) ? probe.duration : 0); };
probe.onerror = () => { clearTimeout(timer); finish(0); };
try { url = await fileService.playableUrl(track); probe.src = url; }
catch { clearTimeout(timer); finish(0); }
});
}

let queueToken = null;

export async function startQueue(tracks) {
if (queueToken) queueToken.cancelled = true;
const token = { cancelled: false }; queueToken = token;
store.setScan({ status: 'reading', total: tracks.length, done: 0, error: null });
const SS = capPlugin('ScopedStorage');
const canBatch = SS && typeof SS.getMetadataBatch === 'function';
const batchSize = perf.caps().scanBatch;
let done = 0, tagged = 0;
let pending = [];
let lastFlush = performance.now();

const flush = async (force = false) => {
if (!pending.length) return;
if (!force && performance.now() - lastFlush < 400 && pending.length < 60) return;
const batch = pending; pending = [];
lastFlush = performance.now();
store.upsertTracks(batch);
try { await db.tracks.putMany(batch.map(p => store.findTrack(p.id)).filter(Boolean)); }
catch (e) { console.warn('[Tags] putMany', e); }
};

try {
for (let i = 0; i < tracks.length; i += batchSize) {
if (token.cancelled) return;
const batch = tracks.slice(i, i + batchSize);
let meta = null;
if (canBatch && batch.some(tr => tr.source === 'native' && tr.uri)) {
try {
const uris = batch.filter(tr => tr.source === 'native' && tr.uri).map(tr => tr.uri);
const res = await SS.getMetadataBatch({ uris, picture: false });
meta = new Map((res && res.items || []).map(m => [m.uri, m]));
} catch (e) { console.warn('[Tags] getMetadataBatch → fallback', e && e.message); meta = null; }
}
const results = await Promise.all(batch.map(async track => {
if (token.cancelled) return null;
try {
const m = meta && track.uri ? meta.get(track.uri) : null;
let patch = null;
if (m && m.ok !== false) {
patch = { id: track.id };
if (m.title) patch.title = m.title;
if (m.artist) patch.artist = m.artist;
if (m.album) patch.album = m.album;
if (m.year) patch.year = String(m.year).slice(0, 4);
if (m.genre) patch.genre = m.genre;
if (m.duration > 0) patch.duration = m.duration;
creditsPatch(patch, track);
} else {
patch = await readOneJs(track);
}
const p = patch || { id: track.id };
if (patch) tagged++;
if (!track.duration && !(p.duration > 0)) {
const dur = await probeDuration(track);
if (dur) p.duration = dur;
}
return p;
} catch (e) {
console.warn('[Tags] файл пропущен:', track.name, e && (e.type || e.message));
return null;
}
}));
if (token.cancelled) return;
for (const p of results) if (p) pending.push(p);
done += batch.length;
store.setScan({ done });
await flush();
await sleep(0);
}
await flush(true);
if (!token.cancelled) {
store.setScan({ status: 'done' });
if (tagged) toast(t('toast.tagsDone', { n: tagged }), 'success');
console.log(`[Tags] очередь завершена: ${tagged}/${tracks.length}`);
}
} catch (e) {
console.error('[Tags] очередь упала', e);
await flush(true).catch(() => {});
store.setScan({ status: 'error', error: String(e && e.message || e) });
}
}

async function id3Fallback(bytes, tags, coverBlob) {
const ID3Writer = await loadScript(
['js/vendor/browser-id3-writer.js', 'https://cdn.jsdelivr.net/npm/browser-id3-writer@4.4.0/dist/browser-id3-writer.js'],
'ID3Writer'
);
const writer = new ID3Writer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
if (tags.title) writer.setFrame('TIT2', tags.title);
if (tags.artist) writer.setFrame('TPE1', [tags.artist]);
if (tags.album) writer.setFrame('TALB', tags.album);
if (tags.year) writer.setFrame('TYER', Number(tags.year) || tags.year);
if (tags.genre) writer.setFrame('TCON', [tags.genre]);
if (coverBlob) writer.setFrame('APIC', { type: 3, data: await coverBlob.arrayBuffer(), description: 'Cover' });
writer.addTag();
return new Uint8Array(writer.arrayBuffer);
}

export async function writeTags(track, tags, coverBlob, onProgress = () => {}) {
const bytes = await fileService.readBytes(track);
if (!bytes) { const e = new Error('needRescan'); e.code = 'needRescan'; throw e; }
console.log(`[Tags] запись тегов: ${track.name} (${track.ext}, вход ${bytes.byteLength} Б, обложка: ${coverBlob ? coverBlob.size + ' Б' : 'нет'})`);
const artistStr = tags.artist || composeArtist(tags.artists, tags.featured);
const albumStr = tags.album || composeAlbums(tags.albums);
const fileTags = { title: tags.title, artist: artistStr, album: albumStr, year: tags.year, genre: tags.genre };
let result;
try {
result = await audioService.writeTags({ bytes, ext: track.ext, tags: fileTags, coverBlob, onProgress });
console.log('[Tags] движок: FFmpeg, выход ' + result.bytes.byteLength + ' Б');
} catch (e) {
if (track.ext === 'mp3') {
console.warn('[Tags] FFmpeg недоступен, ID3Writer fallback:', e && e.message);
result = { bytes: await id3Fallback(bytes, fileTags, coverBlob), warning: 'fallback' };
console.log('[Tags] движок: ID3Writer, выход ' + result.bytes.byteLength + ' Б');
} else throw e;
}
const patch = {
id: track.id,
title: tags.title || track.title,
artist: artistStr, album: albumStr, year: tags.year || '',
genre: tags.genre || track.genre || '',
artists: tags.artists || parseArtistString(artistStr).artists,
featured: tags.featured || parseArtistString(artistStr).featured,
albums: tags.albums || splitAlbums(albumStr)
};
if (coverBlob) {
const small = await downscaleImage(coverBlob, 300);
const key = track.id + ':' + Date.now();
await db.covers.put(key, small); patch.coverKey = key;
coverTried.delete(track.id);
}
store.upsertTracks([patch]);
await db.tracks.putMany([store.findTrack(track.id)].filter(Boolean));
console.log('[Tags] записано:', patch.title, '/', patch.artist);
return result;
}

export default { ensureLib, coverUrl, ensureCover, backdropUrl, invalidateCovers, startQueue, writeTags };