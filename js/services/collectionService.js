/* ============================================================
ONYX · Коллекции = альбомы. Типы («альбом/игра/кавер/…») убраны:
коллекция — это просто альбом с названием, обложкой и треками.
CRUD + персист в IndexedDB + импорт по тегам (альбом/исполнитель).
============================================================ */
import db from '../utils/db.js';
import store from '../store.js';
import { uid, collator, downscaleImage } from '../utils/helpers.js';
import tagService from './tagService.js';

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
  const col = { id: 'c' + uid(), name: name.trim() || 'Без названия', description, trackIds: [...new Set(trackIds)], coverKey, createdAt: Date.now(), updatedAt: Date.now() };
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
export function tracksOf(col) { return (col?.trackIds || []).map(id => store.findTrack(id)).filter(Boolean); }
export function totals(col) {
  const tracks = tracksOf(col);
  return { count: tracks.length, duration: tracks.reduce((s, t) => s + (t.duration || 0), 0), coverTrack: tracks.find(t => t.coverKey) || tracks[0] || null };
}
export async function coverUrl(col) {
  if (!col) return null;
  if (col.coverKey) {
    const rec = await db.covers.get(col.coverKey);
    if (rec && rec.blob) return URL.createObjectURL(rec.blob);
  }
  const { coverTrack } = totals(col);
  return coverTrack ? tagService.coverUrl(coverTrack) : null;
}
export async function setCoverFromFile(id, file) {
  const small = await downscaleImage(file, 300);
  const key = 'col:' + id + ':' + Date.now();
  await db.covers.put(key, small);
  return update(id, { coverKey: key });
}
/* Импорт: собирает альбомы из тегов (альбом / исполнитель).
Дедупликация по имени — типы больше не участвуют. */
export async function importByTag(field, min = 2) {
  const groups = new Map();
  for (const tr of store.get().library.tracks) {
    const key = (field === 'album' ? tr.album : tr.artist) || '';
    if (!key.trim()) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(tr);
  }
  const existing = new Set(list().map(c => c.name.toLowerCase()));
  let created = 0;
  for (const [name, tracks] of groups) {
    if (tracks.length < min) continue;
    if (existing.has(name.toLowerCase())) continue;
    tracks.sort((a, b) => collator.compare(a.title, b.title));
    await create({ name, trackIds: tracks.map(t => t.id) });
    created++;
  }
  console.log(`[Collections] импорт по ${field}: создано ${created}`);
  return created;
}
export default { init, list, get, create, update, remove, restore, addTracks, removeTracks, move, reorder, tracksOf, totals, coverUrl, setCoverFromFile, importByTag };