// js/services/collections/crud.js
/* ============================================================
ONYX · Коллекции-альбомы: персистентное ядро (CRUD + порядок).
Выделено из services/collectionService.js (20 КБ, 6 обязанностей
в одном файле). Здесь только то, что пишет/читает db.collections
и Store:
· init — загрузка снимка +groups объединения (mergeService.load);
· create/update/remove/restore, addTracks/removeTracks;
· move/reorder — ручной порядок треков альбома;
· replaceTrackId — перенос ссылок при переименовании файла;
· tracksOf/totals — производные读数 для UI (обложка-носитель).
Обложки/фон, импорт по тегам, индекс исполнителей и порядок
треков профиля живут в соседних модулях и зовут отсюда только
list/get/update/totals — обратных зависимостей нет (без циклов).
ИЗМЕНЕНО (ФИКС «вечный сплэш на втором запуске, SD-карта»):
init больше НЕ await-ит mergeService.load(). Тот ждёт
fileService.ready() и читает onyx-artists.json через SAF — на
SD-карте DocumentsProvider может отвечать десятки секунд или
зависнуть навсегда, а зависший await держал ВЕСЬ boot и сплэш.
Теперь группы грузятся фоном: индекс исполнителей строится и без
них, а по завершении load() шлёт 'onyx:artists-changed' —
artistIndex сбрасывает кэш, вьюхи перерисовываются сами.
mergeDialog/avatars зовут load() сами (идемпотентен). Локальная
загрузка коллекций из IndexedDB (быстрая) осталась awaited.
Остальное поведение НЕ МЕНЯЛОСЬ: сигнатуры, порядок полей,
union-дедуп треков, таймстампы и логи те же.
============================================================ */
import db from '../../utils/db.js';
import store from '../../store.js';
import { uid } from '../../utils/helpers.js';
import mergeService from '../artistMergeService.js';

export async function init() {
  /* Фон, не критический путь boot: SAF-сайдкар с SD-карты может
     молчать вечно — сплэш и библиотека не должны от него зависеть. */
  mergeService.load()
    .catch(e => console.warn('[Collections] группы объединения не загружены:', e && e.message));
  const rows = await db.collections.getAll();
  rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  store.setCollections(rows);
  console.log(`[Collections] загружено: ${rows.length} · группы профилей грузятся фоном`);
}

export function list() { return store.get().collections; }
export function get(id) { return store.findCollection(id); }

async function persist(col) { store.upsertCollection(col); await db.collections.put(col); }

export async function create({ name, description = '', trackIds = [], coverKey = null }) {
  const col = {
    id: 'c' + uid(), name: name.trim() || 'Без названия', description,
    trackIds: [...new Set(trackIds)], coverKey, createdAt: Date.now(), updatedAt: Date.now(),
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
    coverTrack: tracks.find(t => t.coverKey) || tracks[0] || null,
  };
}

export default {
  init, list, get, create, update, remove, restore,
  addTracks, removeTracks, move, reorder, replaceTrackId, tracksOf, totals,
};