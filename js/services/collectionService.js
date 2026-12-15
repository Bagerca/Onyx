// js/services/collectionService.js
/* ============================================================
ONYX · Коллекции = альбомы. CRUD + персист в IndexedDB + импорт.
ОПТИМИЗАЦИЯ: кэш objectURL, ленивые обложки, pre-baked фон,
импорт одной пачкой.
ФИКС ИМПОРТА: группировка по КАЖДОМУ тегу, а не по склеенной
строке. Трек с альбомами ["BENDY","Remix"] попадает в обе
коллекции; трек "A feat. B" — к обоим авторам.
replaceTrackId — перенос ссылок при переименовании файла.
============================================================ */
import db from '../utils/db.js';
import store from '../store.js';
import { uid, collator, downscaleImage } from '../utils/helpers.js';
import { parseCredits } from '../utils/credits.js';
import tagService from './tagService.js';

const urlCache = new Map();   // coverKey → objectURL
const bdCache = new Map();    // coverKey → { url, prebaked }

function pushUrl(key, url) {
urlCache.set(key, url);
if (urlCache.size > 120) {
const first = urlCache.keys().next().value;
const u = urlCache.get(first);
if (u) URL.revokeObjectURL(u);
urlCache.delete(first);
bdCache.delete(first);
}
}

export async function init() {
const list = await db.collections.getAll();
list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
store.setCollections(list);
console.log(`[Collections] загружено: ${list.length}`);
}
export function list() { return store.get().collections; }
export function get(id) { return store.findCollection(id); }
async function persist(col) { store.upsertCollection(col); await db.collections.put(col); }

export async function create({ name, description = '', trackIds = [], coverKey = null }) {
const col = {
id: 'c' + uid(), name: name.trim() || 'Без названия', description,
trackIds: [...new Set(trackIds)], coverKey, createdAt: Date.now(), updatedAt: Date.now()
};
await persist(col);
console.log('[Collections] создана', col.name);
return col;
}
export async function update(id, patch) {
const col = get(id); if (!col) return null;
const next = { ...col, ...patch, updatedAt: Date.now() };
await persist(next); return next;
}
export async function remove(id) {
const col = get(id); if (!col) return null;
store.removeCollection(id); await db.collections.delete(id);
return col;
}
export async function restore(col) { await persist(col); }
export async function addTracks(id, ids) {
const col = get(id); if (!col) return null;
const set = new Set(col.trackIds);
ids.forEach(i => set.add(i));
return update(id, { trackIds: [...set] });
}
export async function removeTracks(id, ids) {
const col = get(id); if (!col) return null;
const drop = new Set(ids);
return update(id, { trackIds: col.trackIds.filter(i => !drop.has(i)) });
}
export async function move(id, index, dir) {
const col = get(id); if (!col) return null;
const to = index + dir;
if (to < 0 || to >= col.trackIds.length) return col;
const arr = col.trackIds.slice();
const [x] = arr.splice(index, 1); arr.splice(to, 0, x);
return update(id, { trackIds: arr });
}
export async function reorder(id, from, to) {
const col = get(id); if (!col || from === to) return col;
const arr = col.trackIds.slice();
const [x] = arr.splice(from, 1); arr.splice(to, 0, x);
return update(id, { trackIds: arr });
}
/* Перенос ссылок oldId → newId во всех коллекциях (переименование). */
export async function replaceTrackId(oldId, newId) {
if (!oldId || !newId || oldId === newId) return 0;
const changed = [];
for (const c of list()) {
if (!(c.trackIds || []).includes(oldId)) continue;
changed.push({ ...c, trackIds: c.trackIds.map(i => i === oldId ? newId : i), updatedAt: Date.now() });
}
if (!changed.length) return 0;
await db.collections.putMany(changed);
const byId = new Map(changed.map(c => [c.id, c]));
store.setCollections(list().map(c => byId.get(c.id) || c));
console.log(`[Collections] перенос ссылок ${oldId} → ${newId}: ${changed.length}`);
return changed.length;
}
export function tracksOf(col) { return (col?.trackIds || []).map(id => store.findTrack(id)).filter(Boolean); }
export function totals(col) {
const tracks = tracksOf(col);
return {
count: tracks.length,
duration: tracks.reduce((s, t) => s + (t.duration || 0), 0),
coverTrack: tracks.find(t => t.coverKey) || tracks[0] || null
};
}
/* Кэшированная обложка коллекции. Ленивая догрузка из файла. */
export async function coverUrl(col) {
if (!col) return null;
let key = col.coverKey;
if (!key) {
const { coverTrack } = totals(col);
if (!coverTrack) return null;
const url = await tagService.ensureCover(coverTrack);
if (!url) return null;
key = coverTrack.coverKey;
if (!key) return url;
}
if (urlCache.has(key)) return urlCache.get(key);
try {
const rec = await db.covers.get(key);
if (!rec || !rec.blob) return null;
const url = URL.createObjectURL(rec.blob);
pushUrl(key, url);
return url;
} catch (e) { console.warn('[Collections] coverUrl', e); return null; }
}
/* Фон детали: крошечная копия обложки — растяжение даёт размытие бесплатно. */
export async function backdropUrl(col) {
if (!col) return null;
let key = col.coverKey;
if (!key) {
const { coverTrack } = totals(col);
if (!coverTrack) return null;
await tagService.ensureCover(coverTrack);
key = coverTrack.coverKey;
}
if (!key) return null;
if (bdCache.has(key)) return bdCache.get(key);
try {
const bdKey = 'bd:' + key;
let rec = await db.covers.get(bdKey);
if (!rec || !rec.blob) {
const src = await db.covers.get(key);
if (!src || !src.blob) return null;
const tiny = await downscaleImage(src.blob, 48);
await db.covers.put(bdKey, tiny);
rec = { blob: tiny };
}
const res = { url: URL.createObjectURL(rec.blob), prebaked: true };
bdCache.set(key, res);
pushUrl(bdKey, res.url);
return res;
} catch (e) {
console.warn('[Collections] backdropUrl', e);
return null;
}
}
export function invalidateCovers() {
for (const u of urlCache.values()) if (u) URL.revokeObjectURL(u);
urlCache.clear();
for (const v of bdCache.values()) if (v && v.url) URL.revokeObjectURL(v.url);
bdCache.clear();
}
export async function setCoverFromFile(id, file) {
const small = await downscaleImage(file, 300);
const key = 'col:' + id + ':' + Date.now();
await db.covers.put(key, small);
return update(id, { coverKey: key });
}

/**
* Импорт по тегам.
* Группируем по ОТДЕЛЬНЫМ тегам из parseCredits, а не по строке
* "BENDY / Remix" — иначе трек с двумя альбомами создавал одну
* склеенную коллекцию вместо двух.
* field: 'album' → каждый альбом; 'artist' → каждый автор + feat.
* Одна пачка записей вместо N транзакций.
*/
export async function importByTag(field, min = 1) {
const groups = new Map();
let multi = 0;
for (const tr of store.get().library.tracks) {
const c = parseCredits(tr);
const names = field === 'album' ? c.albums : [...c.artists, ...c.featured];
if (names.length > 1) multi++;
for (const raw of names) {
const name = String(raw || '').replace(/\s+/g, ' ').trim();
if (!name) continue;
const key = name.toLowerCase();
let g = groups.get(key);
if (!g) { g = { name, tracks: [] }; groups.set(key, g); }
g.tracks.push(tr);
}
}
const existing = new Set(list().map(c => c.name.toLowerCase()));
const fresh = [];
for (const [key, g] of groups) {
if (g.tracks.length < min) continue;
if (existing.has(key)) continue;
existing.add(key);
const tracks = g.tracks.slice().sort((a, b) => collator.compare(a.title, b.title));
fresh.push({
id: 'c' + uid(), name: g.name, description: '',
trackIds: tracks.map(t => t.id), coverKey: null,
createdAt: Date.now(), updatedAt: Date.now()
});
}
if (fresh.length) {
await db.collections.putMany(fresh);
store.setCollections([...list(), ...fresh]);
}
console.log(`[Collections] импорт по ${field}: тегов ${groups.size}, мультитег-треков ${multi}, создано ${fresh.length}`);
return fresh.length;
}

export default {
init, list, get, create, update, remove, restore, addTracks, removeTracks,
move, reorder, replaceTrackId, tracksOf, totals, coverUrl, backdropUrl,
invalidateCovers, setCoverFromFile, importByTag
};