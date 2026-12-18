// js/services/collectionService.js
/* ============================================================
ONYX · Коллекции = альбомы (CRUD + IndexedDB) + ПРОФИЛИ
ИСПОЛНИТЕЛЕЙ (производные, не персистентные).
ФОН: единый конвейер utils/backdrop.resolveBackdrop — тот же,
что у плеера (запечённый blur 160px, кэш bd2:).
ИМПОРТ: merge вместо skip — существующая по имени коллекция
ПОПОЛНЯЕТСЯ новыми треками (порядок и ручные правки сохраняются).
ПРОФИЛИ: artists() строится из parseCredits (автор + feat),
мемоизация по ссылке library.tracks — правка тегов мгновенно
меняет состав, ноль миграций и дублей.
replaceTrackId — перенос ссылок при переименовании файла.
РУЧНОЙ ПОРЯДОК ТРЕКОВ ПРОФИЛЯ: последовательность id в db.kv
(artistOrder:<key>), сам профиль остаётся производным.
НОВОЕ: ОБЪЕДИНЁННЫЕ ПРОФИЛИ (artistMergeService). После построения
per-key индекса ключи одной группы сворачиваются в комбинированную:
· key/id = первичный ключ группы, merged:true, keys/names/members;
· trackIds — union с дедупликацией (трек с обоими именами считается
  ОДИН раз), count/duration/main/feat пересчитываются по union;
· byKey резолвит ЛЮБОЙ ключ участника → объединённая группа, поэтому
  старые deep-links и кликабельные имена плеера ведут на канонический
  профиль без изменений роутера;
· событие 'onyx:artists-changed' сбрасывает мемоизацию индекса.
Порядок треков объединённого профиля живёт под первичным ключом;
треки остальных участников дописываются по названию (artistTracks).
============================================================ */
import db from '../utils/db.js';
import store from '../store.js';
import { uid, collator, downscaleImage } from '../utils/helpers.js';
import { parseCredits } from '../utils/credits.js';
import { resolveBackdrop } from '../utils/backdrop.js';
import tagService from './tagService.js';
import mergeService from './artistMergeService.js';

const urlCache = new Map();   // coverKey → objectURL (обложки карточек/героя)

function pushUrl(key, url) {
  urlCache.set(key, url);
  if (urlCache.size > 120) {
    const first = urlCache.keys().next().value;
    const u = urlCache.get(first);
    if (u) { try { URL.revokeObjectURL(u); } catch (_) { /* noop */ } }
    urlCache.delete(first);
  }
}

export async function init() {
  try { await mergeService.load(); }
  catch (e) { console.warn('[Collections] группы объединения не загружены:', e && e.message); }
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

/* Кэшированная обложка (альбом ИЛИ профиль — totals работает для обоих). */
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

/* Фон детали: ЕДИНЫЙ конвейер плеера (запечённый blur, кэш bd2:). */
export async function backdropUrl(col) {
  if (!col) return null;
  let key = col.coverKey || null;
  if (!key) {
    const { coverTrack } = totals(col);
    if (!coverTrack) return null;
    try { await tagService.ensureCover(coverTrack); }
    catch (e) { console.warn('[Collections] backdrop ensureCover', e && e.message); }
    key = coverTrack.coverKey || null;
  }
  if (!key) return null;
  return resolveBackdrop({
    key,
    load: async () => {
      const rec = await db.covers.get(key);
      return rec && rec.blob ? rec.blob : null;
    },
  });
}

export function invalidateCovers() {
  for (const u of urlCache.values()) if (u) { try { URL.revokeObjectURL(u); } catch (_) { /* noop */ } }
  urlCache.clear();
}

export async function setCoverFromFile(id, file) {
  const small = await downscaleImage(file, 300);
  const key = 'col:' + id + ':' + Date.now();
  await db.covers.put(key, small);
  return update(id, { coverKey: key });
}

/**
 * Импорт по тегам: группировка по КАЖДОМУ тегу parseCredits.
 * СУЩЕСТВУЮЩИЕ по имени коллекции ПОПОЛНЯЮТСЯ (union, порядок и
 * ручные добавления сохраняются); min применяется только к новым.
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
  const byName = new Map(list().map(c => [c.name.toLowerCase(), c]));
  const fresh = [], updated = [];
  let added = 0;
  for (const [key, g] of groups) {
    const exist = byName.get(key);
    if (exist) {
      const have = new Set(exist.trackIds);
      const add = g.tracks
        .filter(t => !have.has(t.id))
        .sort((a, b) => collator.compare(a.title, b.title))
        .map(t => t.id);
      if (add.length) {
        added += add.length;
        updated.push({ ...exist, trackIds: [...exist.trackIds, ...add], updatedAt: Date.now() });
      }
      continue;
    }
    if (g.tracks.length < min) continue;
    const col = {
      id: 'c' + uid(), name: g.name, description: '',
      trackIds: g.tracks.slice().sort((a, b) => collator.compare(a.title, b.title)).map(t => t.id),
      coverKey: null, createdAt: Date.now(), updatedAt: Date.now()
    };
    byName.set(key, col);
    fresh.push(col);
  }
  if (updated.length) await db.collections.putMany(updated);
  if (fresh.length) await db.collections.putMany(fresh);
  if (updated.length || fresh.length) {
    const byId = new Map(updated.map(c => [c.id, c]));
    store.setCollections([...list().map(c => byId.get(c.id) || c), ...fresh]);
  }
  console.log(`[Collections] импорт по ${field}: тегов ${groups.size}, мультитег-треков ${multi}, создано ${fresh.length}, дополнено ${updated.length} (+${added} треков)`);
  return { created: fresh.length, updated: updated.length, added };
}

/* ============================================================
   ПРОФИЛИ ИСПОЛНИТЕЛЕЙ — производный индекс.
   Ключ = нормализованное имя (lowercase). Трек попадает к артисту,
   если он автор ИЛИ фитующий (один раз на трек).
   ОБЪЕДИНЕНИЕ: ключи групп artistMergeService сворачиваются в
   комбинированный профиль (см. шапку модуля).
============================================================ */
let artistCache = { ref: null, list: [], byKey: new Map() };

function normKey(key) {
  return String(key || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/* Конфигурация объединения изменилась — индекс обязан пересобраться. */
try {
  window.addEventListener('onyx:artists-changed', () => {
    artistCache = { ref: null, list: [], byKey: new Map() };
    console.log('[Collections] индекс исполнителей сброшен (объединение профилей)');
  });
} catch (_) { /* noop */ }

export function artists() {
  const tracks = store.get().library.tracks;
  if (artistCache.ref === tracks) return artistCache.list;
  const map = new Map();
  for (const tr of tracks) {
    let c;
    try { c = parseCredits(tr); } catch (_) { continue; }
    const mains = new Set(c.artists.map(n => n.toLowerCase()));
    const seen = new Set();
    for (const name of [...c.artists, ...c.featured]) {
      const key = name.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      let g = map.get(key);
      if (!g) {
        g = {
          id: 'artist:' + key, key, name,
          trackIds: [], count: 0, duration: 0,
          mainCount: 0, featCount: 0, albumSet: new Set(), coverTrack: null,
        };
        map.set(key, g);
      }
      g.trackIds.push(tr.id);
      g.count++;
      g.duration += tr.duration || 0;
      if (mains.has(key)) g.mainCount++; else g.featCount++;
      for (const al of c.albums) g.albumSet.add(al.toLowerCase());
      if (!g.coverTrack || (!g.coverTrack.coverKey && tr.coverKey)) g.coverTrack = tr;
    }
  }
  /* --- сворачивание объединённых профилей --- */
  const merges = mergeService.groups();
  for (const mg of merges) {
    const primary = mg.keys[0];
    const members = mg.keys.map(k => map.get(k)).filter(Boolean);
    if (!members.length) continue;   // под этими именами сейчас нет треков
    const keySet = new Set(mg.keys);
    const seen = new Set();
    const trackIds = [];
    let duration = 0, mainCount = 0, featCount = 0;
    const albumSet = new Set();
    let coverTrack = null;
    for (const m of members) {
      for (const id of m.trackIds) {
        if (seen.has(id)) continue;   // трек с обоими именами — ОДИН раз
        seen.add(id);
        const tr = store.findTrack(id);
        if (!tr) continue;
        trackIds.push(id);
        duration += tr.duration || 0;
        let c = null;
        try { c = parseCredits(tr); } catch (_) { c = null; }
        const mains = c ? new Set(c.artists.map(n => n.toLowerCase())) : null;
        const isMain = mains ? mg.keys.some(k => mains.has(k)) : false;
        if (isMain) mainCount++; else featCount++;
        if (c) for (const al of c.albums) albumSet.add(al.toLowerCase());
        if (!coverTrack || (!coverTrack.coverKey && tr.coverKey)) coverTrack = tr;
      }
    }
    if (!trackIds.length) continue;
    const primaryMember = members.find(m => m.key === primary) || null;
    /* Имя группы в приоритете; fallback-ключ (lowercase) заменяем
       настоящим именем участника, если оно есть. */
    const name = (mg.name && mg.name !== primary)
      ? mg.name
      : (primaryMember ? primaryMember.name : mg.name) || primary;
    const names = [name, ...members.map(m => m.name).filter(n => normKey(n) !== normKey(name))];
    const combined = {
      id: 'artist:' + primary,
      key: primary,
      name,
      merged: true,
      mergeId: mg.id,
      keys: mg.keys.slice(),
      names,
      memberCount: mg.keys.length,
      members: members.map(m => ({ key: m.key, name: m.name, count: m.count })),
      trackIds,
      count: trackIds.length,
      duration,
      mainCount,
      featCount,
      albumCount: albumSet.size,
      coverTrack,
      description: '',
    };
    mg.keys.forEach(k => map.delete(k));
    map.set(primary, combined);
    void keySet;
  }
  const list = [...map.values()].map(g => {
    if (g.merged) return g;
    const { albumSet, ...rest } = g;
    return { ...rest, albumCount: albumSet.size, description: '' };
  });
  /* byKey: канонический ключ + ВСЕ ключи участников объединённых групп. */
  const byKey = new Map();
  for (const g of list) {
    byKey.set(g.key, g);
    if (g.merged) for (const k of g.keys) byKey.set(k, g);
  }
  artistCache = { ref: tracks, list, byKey };
  console.log('[Collections] индекс исполнителей:', list.length,
    merges.length ? '(объединённых групп: ' + merges.length + ')' : '');
  return list;
}

export function artistByKey(key) {
  artists();
  return artistCache.byKey.get(normKey(key)) || null;
}

/* ============================================================
   РУЧНОЙ ПОРЯДОК ТРЕКОВ ПРОФИЛЯ.
   Хранится ТОЛЬКО последовательность id (db.kv), сам профиль
   остаётся производным. Ручка порядка в строках профиля работает
   тем же кодом, что и у альбома.
============================================================ */
const ORDER_PREFIX = 'artistOrder:';
const orderCache = new Map();   // normKey → ids[] | null

/** Загрузить сохранённый порядок (один раз на артиста, дальше из памяти). */
export async function loadArtistOrder(key) {
  const k = normKey(key);
  if (orderCache.has(k)) return orderCache.get(k);
  let ids = null;
  try {
    const rec = await db.kv.get(ORDER_PREFIX + k);
    if (Array.isArray(rec) && rec.length) ids = rec.filter(Boolean);
  } catch (e) { console.warn('[Collections] порядок треков артиста не прочитан:', k, e && e.message); }
  orderCache.set(k, ids && ids.length ? ids : null);
  return orderCache.get(k);
}

export function hasArtistOrder(key) {
  const ids = orderCache.get(normKey(key));
  return !!(ids && ids.length);
}

export async function setArtistOrder(key, ids) {
  const k = normKey(key);
  const list = [...new Set((ids || []).filter(Boolean))];
  orderCache.set(k, list.length ? list : null);
  try { await db.kv.set(ORDER_PREFIX + k, list.length ? list : null); }
  catch (e) { console.warn('[Collections] порядок треков артиста не сохранён:', k, e && e.message); }
  console.log('[Collections] порядок треков артиста:', k, list.length ? list.length + ' шт.' : 'сброшен');
  return list;
}

export function resetArtistOrder(key) { return setArtistOrder(key, []); }

/**
 * Треки профиля в порядке экрана: сохранённая последовательность,
 * новые треки — в конец по названию, исчезнувшие отфильтрованы.
 * Без сохранённого порядка — обычная сортировка по названию.
 */
export function artistTracks(group) {
  if (!group) return [];
  const tracks = tracksOf(group);
  const order = orderCache.get(normKey(group.key));
  if (!order || !order.length) {
    return tracks.slice().sort((a, b) => collator.compare(a.title, b.title));
  }
  const byId = new Map(tracks.map(t => [t.id, t]));
  const out = [], seen = new Set();
  for (const id of order) {
    const t = byId.get(id);
    if (t && !seen.has(id)) { out.push(t); seen.add(id); }
  }
  const rest = tracks.filter(t => !seen.has(t.id)).sort((a, b) => collator.compare(a.title, b.title));
  return [...out, ...rest];
}

/** Переставить трек профиля и сохранить последовательность. */
export async function reorderArtist(key, from, to, currentIds) {
  const ids = (currentIds || []).slice();
  if (from === to || from < 0 || to < 0 || from >= ids.length || to >= ids.length) return ids;
  const [x] = ids.splice(from, 1);
  ids.splice(to, 0, x);
  await setArtistOrder(key, ids);
  return ids;
}

// TODO: Future Enhancement — «закрепить профиль» → персистентная коллекция.
export default {
  init, list, get, create, update, remove, restore, addTracks, removeTracks,
  move, reorder, replaceTrackId, tracksOf, totals, coverUrl, backdropUrl,
  invalidateCovers, setCoverFromFile, importByTag, artists, artistByKey,
  loadArtistOrder, hasArtistOrder, setArtistOrder, resetArtistOrder, artistTracks, reorderArtist
};