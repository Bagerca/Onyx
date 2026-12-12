/* ============================================================
ONYX · Чтение тегов (jsmediatags) + прогрессивная очередь +
LRU-кэш обложек. Запись: FFmpeg (все форматы, -c:a copy),
fallback ID3Writer для MP3 без FFmpeg.
Авторство хранится структурно (artists/featured/albums) и
строкой для совместимости со списком/поиском/плеером.
============================================================ */
import db from '../utils/db.js';
import store from '../store.js';
import { loadScript, downscaleImage, sleep } from '../utils/helpers.js';
import { parseArtistString, splitAlbums, composeArtist, composeAlbums } from '../utils/credits.js';
import { toast } from '../components/modal.js';
import { t } from '../utils/strings.js';
import fileService from './fileService.js';
import audioService from './audioService.js';

let lib = null;
export function ensureLib() {
if (!lib) lib = loadScript(
['js/vendor/jsmediatags.min.js', 'https://cdn.jsdelivr.net/npm/jsmediatags@3.9.7/dist/jsmediatags.min.js'],
'jsmediatags'
);
return lib;
}

const urlCache = new Map();
export async function coverUrl(track) {
if (!track || !track.coverKey) return null;
if (urlCache.has(track.coverKey)) return urlCache.get(track.coverKey);
try {
const rec = await db.covers.get(track.coverKey);
if (!rec || !rec.blob) return null;
const url = URL.createObjectURL(rec.blob);
urlCache.set(track.coverKey, url);
if (urlCache.size > 150) { const first = urlCache.keys().next().value; URL.revokeObjectURL(urlCache.get(first)); urlCache.delete(first); }
return url;
} catch (e) { console.warn('[Tags] coverUrl', e); return null; }
}
export function invalidateCovers() { for (const u of urlCache.values()) URL.revokeObjectURL(u); urlCache.clear(); }

async function readOne(track) {
const jsmediatags = await ensureLib();
let blob;
if (track.source === 'native') { const bytes = await fileService.readBytes(track); if (!bytes) return null; blob = new Blob([bytes]); }
else { const file = fileService.getFile(track); if (!file) return null; blob = file; }
const tags = await new Promise((resolve, reject) => {
try { jsmediatags.read(blob, { onSuccess: r => resolve(r.tags || {}), onError: e => reject(e) }); } catch (e) { reject(e); }
});
const patch = { id: track.id };
if (tags.title) patch.title = tags.title;
if (tags.artist) patch.artist = tags.artist;
if (tags.album) patch.album = tags.album;
if (tags.year) patch.year = String(tags.year);
if (tags.genre) patch.genre = tags.genre;
const parsed = parseArtistString(patch.artist || track.artist || '');
patch.artists = parsed.artists;
patch.featured = parsed.featured;
patch.albums = splitAlbums(patch.album || track.album || '');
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

const probe = new Audio(); probe.preload = 'metadata';
function probeDuration(track) {
return new Promise(async resolve => {
let url = null, done = false;
const finish = val => { if (done) return; done = true; probe.removeAttribute('src'); try { probe.load(); } catch {} if (url) URL.revokeObjectURL(url); resolve(val); };
const timer = setTimeout(() => finish(0), 5000);
probe.onloadedmetadata = () => { clearTimeout(timer); finish(Number.isFinite(probe.duration) ? probe.duration : 0); };
probe.onerror = () => { clearTimeout(timer); finish(0); };
try { url = await fileService.playableUrl(track); probe.src = url; } catch { clearTimeout(timer); finish(0); }
});
}

let queueToken = null;
export async function startQueue(tracks) {
if (queueToken) queueToken.cancelled = true;
const token = { cancelled: false }; queueToken = token;
store.setScan({ status: 'reading', total: tracks.length, done: 0, error: null });
let done = 0, tagged = 0;
try {
for (let i = 0; i < tracks.length; i += 6) {
if (token.cancelled) return;
const batch = tracks.slice(i, i + 6), patches = [];
for (const track of batch) {
if (token.cancelled) return;
try {
const patch = await readOne(track);
if (patch) { patches.push(patch); tagged++; }
if (!track.duration) {
const dur = await probeDuration(track);
if (dur) { const p = patches.find(x => x.id === track.id) || { id: track.id }; p.duration = dur; if (!patches.includes(p)) patches.push(p); }
}
} catch (e) { console.warn('[Tags] файл пропущен:', track.name, e && e.type || e); }
done++;
}
if (patches.length) { store.upsertTracks(patches); await db.tracks.putMany(patches.map(p => store.findTrack(p.id)).filter(Boolean)); }
store.setScan({ done });
await sleep(0);
}
if (!token.cancelled) { store.setScan({ status: 'done' }); if (tagged) toast(t('toast.tagsDone', { n: tagged }), 'success'); }
} catch (e) { console.error('[Tags] очередь упала', e); store.setScan({ status: 'error', error: String(e && e.message || e) }); }
}

/* --- Запись тегов --- */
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
const artistStr = tags.artist || composeArtist(tags.artists, tags.featured);
const albumStr = tags.album || composeAlbums(tags.albums);
const fileTags = { title: tags.title, artist: artistStr, album: albumStr, year: tags.year, genre: tags.genre };
let result;
try {
result = await audioService.writeTags({ bytes, ext: track.ext, tags: fileTags, coverBlob, onProgress });
} catch (e) {
if (track.ext === 'mp3') {
console.warn('[Tags] FFmpeg недоступен, ID3Writer fallback', e);
result = { bytes: await id3Fallback(bytes, fileTags, coverBlob), warning: 'fallback' };
} else throw e;
}
const patch = {
id: track.id,
title: tags.title || track.title,
artist: artistStr, album: albumStr, year: tags.year || '',
artists: tags.artists || parseArtistString(artistStr).artists,
featured: tags.featured || parseArtistString(artistStr).featured,
albums: tags.albums || splitAlbums(albumStr)
};
if (coverBlob) {
const small = await downscaleImage(coverBlob, 300);
const key = track.id + ':' + Date.now();
await db.covers.put(key, small); patch.coverKey = key;
}
store.upsertTracks([patch]);
await db.tracks.putMany([store.findTrack(track.id)].filter(Boolean));
console.log('[Tags] записано:', patch.title, '/', patch.artist);
return result;
}

export default { ensureLib, coverUrl, invalidateCovers, startQueue, writeTags };