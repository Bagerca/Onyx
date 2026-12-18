// js/services/artistMergeService.js
/* ============================================================
ONYX · Объединённые профили исполнителей (SquigglyDigg = Hailey Lain).
НОВОЕ: слой конфигурации ПОВЕРХ производного индекса artists().
Сам индекс не «замораживается»: состав профиля по-прежнему решают
теги, а этот сервис хранит только ГРУППЫ КЛЮЧЕЙ (нормализованных имён).
· персист — db.kv['artistMerges'] (kv-стор уже есть, миграции БД нет);
· RAM-индекс key → group; ключ принадлежит максимум одной группе;
· merge() разворачивает уже объединённые группы (схлопывает их);
· первичный ключ ВСЕГДА первый в keys[] — по нему живут канонический
  URL профиля (#/artists/:key) и ручной порядок (artistOrder:<key>);
· после мутаций — window-событие 'onyx:artists-changed' (паттерн
  'onyx:trackcolor'): collectionService сбрасывает мемоизацию,
  вьюхи перерисовываются. Сервис НЕ импортирует collectionService
  (без циклов): имена/счётчики для диалога поставляет вьюха.
============================================================ */
import db from '../utils/db.js';
import { uid } from '../utils/helpers.js';
import { artistKey } from '../utils/credits.js';

const KV_KEY = 'artistMerges';
const SCHEMA_VERSION = 1;

let mergeGroups = [];
const byKey = new Map();      // normKey → group
let loading = null;
let loaded = false;

function emit() {
  try { window.dispatchEvent(new CustomEvent('onyx:artists-changed')); }
  catch (_) { /* noop */ }
}

function reindex() {
  byKey.clear();
  for (const g of mergeGroups) for (const k of g.keys) byKey.set(k, g);
}

function cleanName(v) {
  return String(v || '').replace(/\s+/g, ' ').trim();
}

/** Валидация записи из kv: ≥2 уникальных ключа, имя, таймстампы. */
function validGroup(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const keys = [...new Set((Array.isArray(raw.keys) ? raw.keys : []).map(artistKey).filter(Boolean))];
  if (keys.length < 2) return null;
  return {
    id: String(raw.id || 'am:' + uid()),
    name: cleanName(raw.name) || keys[0],
    keys,
    createdAt: Number(raw.createdAt) || Date.now(),
    updatedAt: Number(raw.updatedAt) || Date.now(),
  };
}

async function persist() {
  try {
    await db.kv.set(KV_KEY, { version: SCHEMA_VERSION, updatedAt: Date.now(), groups: mergeGroups });
  } catch (e) {
    console.warn('[ArtistMerge] не сохранено в kv:', e && e.message);
  }
}

/** Идемпотентная загрузка. Зовётся из collectionService.init() и мутаций. */
export function load() {
  if (loaded) return Promise.resolve();
  if (loading) return loading;
  loading = (async () => {
    try {
      const rec = await db.kv.get(KV_KEY);
      const claimed = new Set();
      const list = [];
      for (const raw of (rec && Array.isArray(rec.groups) ? rec.groups : [])) {
        const g = validGroup(raw);
        if (!g) continue;
        /* Ключ — максимум в одной группе: повторяющиеся отбрасываем. */
        const keys = g.keys.filter(k => !claimed.has(k));
        if (keys.length < 2) continue;
        keys.forEach(k => claimed.add(k));
        list.push({ ...g, keys });
      }
      mergeGroups = list;
      reindex();
      loaded = true;
      console.log('[ArtistMerge] загружено групп:', mergeGroups.length);
    } catch (e) {
      console.warn('[ArtistMerge] load:', e && e.message);
      mergeGroups = [];
      reindex();
      loaded = true;
    }
  })().finally(() => { loading = null; });
  return loading;
}

export function isLoaded() { return loaded; }

/** Список групп (копия массива; сами группы не мутируем снаружи). */
export function groups() { return mergeGroups.slice(); }

/** Группа по ЛЮБОМУ ключу участника (или null). */
export function groupOf(key) {
  return byKey.get(artistKey(key)) || null;
}

/**
 * Объединить ключи в одну группу. Ключи уже объединённых профилей
 * разворачиваются автоматически. displayName — отображаемое имя;
 * его ключ становится первичным (если он среди участников).
 * @returns {Promise<Object|null>} группа или null (нечего объединять)
 */
export async function merge(keys, displayName) {
  await load();
  const wanted = new Set();
  for (const raw of (keys || [])) {
    const k = artistKey(raw);
    if (!k) continue;
    const existing = byKey.get(k);
    if (existing) existing.keys.forEach(x => wanted.add(x));
    else wanted.add(k);
  }
  if (wanted.size < 2) {
    console.warn('[ArtistMerge] нечего объединять (ключей < 2):', [...wanted]);
    return null;
  }
  const name = cleanName(displayName);
  let primary = artistKey(name);
  if (!wanted.has(primary)) primary = [...wanted][0];
  const orderedKeys = [primary, ...[...wanted].filter(k => k !== primary)];
  const touched = mergeGroups.filter(g => g.keys.some(k => wanted.has(k)));
  const createdAt = touched.length ? Math.min(...touched.map(g => g.createdAt)) : Date.now();
  const next = {
    id: 'am:' + uid(),
    name: name || primary,
    keys: orderedKeys,
    createdAt,
    updatedAt: Date.now(),
  };
  mergeGroups = mergeGroups.filter(g => !touched.includes(g));
  mergeGroups.push(next);
  reindex();
  await persist();
  console.log('[ArtistMerge] объединено:', next.name, '←', orderedKeys.join(', '));
  emit();
  return next;
}

/** Разъединить группу по id группы ИЛИ любому ключу участника. */
export async function unmerge(idOrKey) {
  await load();
  const g = mergeGroups.find(x => x.id === idOrKey) || byKey.get(artistKey(idOrKey)) || null;
  if (!g) return null;
  mergeGroups = mergeGroups.filter(x => x !== g);
  reindex();
  await persist();
  console.log('[ArtistMerge] разъединено:', g.name, '(' + g.keys.join(', ') + ')');
  emit();
  return g;
}

// TODO: Future Enhancement — сайдкар onyx-artist-merges.json в папке музыки
// (переживает переустановку) и синхронизация групп с облаком.
export default { load, isLoaded, groups, groupOf, merge, unmerge };