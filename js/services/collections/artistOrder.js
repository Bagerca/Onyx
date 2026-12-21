// js/services/collections/artistOrder.js
/* ============================================================
ONYX · РУЧНОЙ ПОРЯДОК ТРЕКОВ ПРОФИЛЯ исполнителя.
Выделено из services/collectionService.js.
Хранится ТОЛЬКО последовательность id (db.kv, ключ artistOrder:<key>),
сам профиль остаётся производным — теги по-прежнему решают состав.
· loadArtistOrder — один раз на артиста, дальше из памяти;
· artistTracks — сохранённая последовательность, новые треки в конец
  по названию, исчезнувшие отфильтрованы; без порядка — сортировка
  по названию;
· reorderArtist — перестановка + персист (зовётся из rowOrder/меню).
Ключ нормализуется тем же normKey, что и индекс исполнителей:
у объединённой группы порядок живёт под ПЕРВИЧНЫМ ключом.
ПОВЕДЕНИЕ НЕ МЕНЯЛОСЬ.
============================================================ */
import db from '../../utils/db.js';
import { collator } from '../../utils/helpers.js';
import { tracksOf } from './crud.js';
import { normKey } from './artistIndex.js';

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

export default {
  loadArtistOrder, hasArtistOrder, setArtistOrder, resetArtistOrder,
  artistTracks, reorderArtist,
};