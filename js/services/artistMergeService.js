// js/services/artistMergeService.js
/* ============================================================
ONYX · Объединённые профили исполнителей (SquigglyDigg = Hailey Lain).
Слой конфигурации ПОВЕРХ производного индекса artists(): сам индекс
не «замораживается», состав по-прежнему решают теги, а здесь живут
только ГРУППЫ КЛЮЧЕЙ (нормализованных имён).
НОВОЕ: ПЕРЕНОСИМОСТЬ. Источник правды — onyx-artists.json в КОРНЕ
музыкальной папки (паттерн trackColorService/onyx-colors.json),
db.kv['artistMerges'] — зеркало-fallback, когда папка недоступна
для записи. Перенёс папку на другое устройство → группы приехали
вместе с ней; ключи — имена, не id треков и не SAF-URI, поэтому
конфиг не зависит ни от путей, ни от платформы.
Правила:
· загрузка — файл ⊕ kv, побеждает более свежий СНИМОК ЦЕЛИКОМ
  (по updatedAt): разъединение не «воскресает» из старого файла;
· kv принимается только для ТЕКУЩЕГО источника (kind:name) —
  группы чужой папки не прилипают к новой;
· битый JSON → восстановление из kv + audit('artists.fileCorrupt');
· merge/unmerge пишут СРАЗУ (await persistNow): это одиночное
  действие пользователя, терять его при закрытии приложения нельзя;
  debounce оставлен для само-лечения и будущих пакетных операций;
· запись файла best-effort под withLock, kv — всегда; при отказе
  одноразовый warning-тост, UI не ломается;
· смена источника перечитывает сайдкар; если доступа ещё нет
  (boot раньше восстановления прав), чтение повторяется по
  следующему изменению библиотеки — после рескана файл доедет.
После мутаций — window-событие 'onyx:artists-changed': collectionService
сбрасывает мемоизацию, вьюхи перерисовываются. Сервис НЕ импортирует
collectionService (без циклов).
ИЗМЕНЕНО (партия U1b-3): локальная строка sourceSig заменена ОБЩИМ
utils/sourceSig.js (идентичная копия жила в colors/sidecar). Формат
сигнатуры kind:name / 'none' НЕ менялся — от него зависит приём
kv-зеркала только для текущего источника.
============================================================ */
import db from '../utils/db.js';
import store from '../store.js';
import fileService from './fileService.js';
import { uid } from '../utils/helpers.js';
import { artistKey } from '../utils/credits.js';
import { withLock } from '../utils/locks.js';
import { audit } from '../utils/audit.js';
import { toast } from '../components/modal.js';
import { t } from '../utils/strings.js';
import { sourceSig } from '../utils/sourceSig.js';

export const ARTISTS_FILE = 'onyx-artists.json';
const KV_KEY = 'artistMerges';
const SCHEMA_VERSION = 1;
const PERSIST_DEBOUNCE_MS = 1200;
const LOCK_KEY = 'onyx:artists-sidecar';
const RELOAD_DEBOUNCE_MS = 900;
let mergeGroups = [];
const byKey = new Map();          // normKey → group
let loading = null, loaded = false, wired = false;
let reading = null;               // дедуп параллельных перечитываний
let revision = 0;                 // updatedAt снимка (время последней мутации)
let dirty = false, persistTimer = 0, reloadTimer = 0;
let fileLoaded = false;           // сайдкар успешно прочитан (или его точно нет)
let fileWarned = false;
let lastSourceSig = 'none';
const cleanName = v => String(v || '').replace(/\s+/g, ' ').trim();
function emit() {
  try { window.dispatchEvent(new CustomEvent('onyx:artists-changed')); }
  catch (_) { /* noop */ }
}
function reindex() {
  byKey.clear();
  for (const g of mergeGroups) for (const k of g.keys) byKey.set(k, g);
}
/** Валидация записи: ≥2 уникальных ключа, имя, таймстампы. */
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
/** Ключ — максимум в одной группе: повторяющиеся ключи отбрасываем. */
function normalizeGroups(rawList) {
  const claimed = new Set();
  const out = [];
  for (const raw of (Array.isArray(rawList) ? rawList : [])) {
    const g = validGroup(raw);
    if (!g) continue;
    const keys = g.keys.filter(k => !claimed.has(k));
    if (keys.length < 2) continue;
    keys.forEach(k => claimed.add(k));
    out.push({ ...g, keys });
  }
  return out;
}
function serialize() {
  return {
    app: 'onyx',
    kind: 'artists',
    version: SCHEMA_VERSION,
    updatedAt: revision || Date.now(),
    groups: mergeGroups.map(g => ({
      id: g.id, name: g.name, keys: g.keys.slice(),
      createdAt: g.createdAt, updatedAt: g.updatedAt,
    })),
  };
}
/* ---------- персист: kv всегда, файл — best effort ---------- */
function schedulePersist() {
  dirty = true;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = 0;
    persistNow().catch(e => console.warn('[ArtistMerge] persist:', e && e.message));
  }, PERSIST_DEBOUNCE_MS);
}
/** Немедленная запись снимка (мутации пользователя, само-лечение). */
export async function persistNow() {
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = 0; }
  if (!dirty) return false;
  dirty = false;
  const snap = serialize();
  const src = store.get().library.source;
  return withLock(LOCK_KEY, async () => {
    /* kv — всегда: группы переживают перезапуск даже без папки. */
    try {
      await db.kv.set(KV_KEY, {
        source: src ? { kind: src.kind, name: src.name } : null,
        updatedAt: snap.updatedAt,
        groups: snap.groups,
      });
    } catch (e) { console.warn('[ArtistMerge] kv persist:', e && e.message); }
    /* Файл в папке — источник правды и носитель при переносе. */
    try {
      await fileService.writeFolderText(ARTISTS_FILE, JSON.stringify(snap, null, 2));
      fileWarned = false;
      console.log('[ArtistMerge] сайдкар записан:', snap.groups.length, 'групп →', ARTISTS_FILE);
      return true;
    } catch (e) {
      console.warn('[ArtistMerge] сайдкар не записан:', e && (e.code || e.message));
      if (!fileWarned) { fileWarned = true; toast(t('artists.fileWarn'), 'warning', 6000); }
      return false;
    }
  });
}
/* ---------- загрузка: файл ⊕ kv (свежий снимок целиком) ---------- */
function pickSnapshot(fileSnap, kvSnap) {
  if (fileSnap && kvSnap) {
    return (Number(kvSnap.updatedAt) || 0) > (Number(fileSnap.updatedAt) || 0) ? kvSnap : fileSnap;
  }
  return fileSnap || kvSnap || null;
}
async function loadAll() {
  const cur = sourceSig(store.get().library.source);
  /* kv-зеркало принимаем только для ТЕКУЩЕГО источника. */
  let kvSnap = null;
  try {
    const rec = await db.kv.get(KV_KEY);
    if (rec && Array.isArray(rec.groups) && sourceSig(rec.source) === cur) kvSnap = rec;
  } catch (e) { console.warn('[ArtistMerge] kv load:', e && e.message); }
  let fileSnap = null, fileBroken = false;
  fileLoaded = false;
  try {
    const text = await fileService.readFolderText(ARTISTS_FILE);
    fileLoaded = true;                       // доступ есть: файл прочитан или его нет
    if (text) {
      try {
        const parsed = JSON.parse(text);
        if (parsed && parsed.app === 'onyx' && Array.isArray(parsed.groups)) fileSnap = parsed;
        else fileBroken = true;
      } catch (_) { fileBroken = true; }
    }
  } catch (e) {
    console.log('[ArtistMerge] сайдкар недоступен:', e && (e.code || e.message));
  }
  if (fileBroken) {
    console.warn('[ArtistMerge] JSON повреждён — восстанавливаю из kv/чистого листа');
    audit('artists.fileCorrupt', {});
  }
  const picked = fileBroken ? kvSnap : pickSnapshot(fileSnap, kvSnap);
  mergeGroups = normalizeGroups(picked && picked.groups);
  reindex();
  revision = Number(picked && picked.updatedAt) || (mergeGroups.length ? Date.now() : 0);
  console.log('[ArtistMerge] загружено групп:', mergeGroups.length,
    fileSnap ? '(файл)' : kvSnap ? '(kv-зеркало)' : '(пусто)');
  /* Само-лечение: kv знал больше файла / файла нет / файл битый. */
  if (fileBroken || !fileSnap) {
    if (mergeGroups.length) schedulePersist();
  } else if (kvSnap && (Number(kvSnap.updatedAt) || 0) > (Number(fileSnap.updatedAt) || 0)) {
    schedulePersist();
  }
}
/** Дедуп перечитываний (boot + повтор после восстановления доступа). */
function readSidecar() {
  if (reading) return reading;
  reading = loadAll()
    .catch(e => console.warn('[ArtistMerge] loadAll:', e && e.message))
    .finally(() => { reading = null; });
  return reading;
}
function scheduleReload() {
  if (reloadTimer) return;
  reloadTimer = setTimeout(() => {
    reloadTimer = 0;
    readSidecar().then(() => emit()).catch(() => {});
  }, RELOAD_DEBOUNCE_MS);
}
/** Идемпотентная загрузка. Зовётся из collectionService.init() и мутаций. */
export function load() {
  if (loaded) return Promise.resolve();
  if (loading) return loading;
  loading = (async () => {
    try {
      await fileService.ready();
      lastSourceSig = sourceSig(store.get().library.source);
      await readSidecar();
      if (!wired) {
        wired = true;
        store.subscribe(['library'], onLibrary, s => [s.library.source, s.library.tracks]);
      }
      loaded = true;
      console.log('[ArtistMerge] готов · источник:', lastSourceSig, '· групп:', mergeGroups.length);
      emit();
    } catch (e) {
      console.warn('[ArtistMerge] load:', e && e.message);
      loaded = true;
    }
  })().finally(() => { loading = null; });
  return loading;
}
function onLibrary() {
  const sig = sourceSig(store.get().library.source);
  if (sig !== lastSourceSig) {
    lastSourceSig = sig;
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = 0; }
    if (dirty) console.warn('[ArtistMerge] источник сменился до записи — группы останутся в kv');
    dirty = false;
    fileWarned = false;
    console.log('[ArtistMerge] источник сменился — перечитываю сайдкар');
    readSidecar().then(() => emit()).catch(e => console.warn('[ArtistMerge] reload:', e && e.message));
    return;
  }
  /* Доступ к папке мог появиться позже boot (права/рескан) — добираем файл. */
  if (!fileLoaded) scheduleReload();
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
  revision = Date.now();
  const next = {
    id: 'am:' + uid(),
    name: name || primary,
    keys: orderedKeys,
    createdAt,
    updatedAt: revision,
  };
  mergeGroups = mergeGroups.filter(g => !touched.includes(g));
  mergeGroups.push(next);
  reindex();
  dirty = true;
  await persistNow();
  audit('artists.merge', { name: next.name, keys: orderedKeys.length });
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
  revision = Date.now();
  dirty = true;
  await persistNow();
  audit('artists.unmerge', { name: g.name, keys: g.keys.length });
  console.log('[ArtistMerge] разъединено:', g.name, '(' + g.keys.join(', ') + ')');
  emit();
  return g;
}
export function stats() {
  let keys = 0;
  for (const g of mergeGroups) keys += g.keys.length;
  return { groups: mergeGroups.length, keys, loaded, fileLoaded, file: ARTISTS_FILE };
}
/**
 * Сброс библиотеки (настройки): чистим RAM + kv-зеркало.
 * Файл onyx-artists.json в папке музыки НЕ удаляется — это данные
 * пользователя: следующий скан той же папки вернёт объединения.
 */
export async function reset() {
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = 0; }
  if (reloadTimer) { clearTimeout(reloadTimer); reloadTimer = 0; }
  dirty = false;
  fileWarned = false;
  fileLoaded = false;
  revision = 0;
  mergeGroups = [];
  reindex();
  try { await db.kv.set(KV_KEY, null); } catch (e) { console.warn('[ArtistMerge] reset kv:', e && e.message); }
  emit();
  console.log('[ArtistMerge] кэш групп сброшен (файл в папке сохранён)');
}
// TODO: Future Enhancement — слияние групп с облаком поверх того же
// снимка (conflict-resolution уже снимочный, по updatedAt).
export default {
  load, isLoaded, groups, groupOf, merge, unmerge,
  persistNow, stats, reset, ARTISTS_FILE,
};