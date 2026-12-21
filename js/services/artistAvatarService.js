// js/services/artistAvatarService.js
/* ============================================================
ONYX · Аватары исполнителей из папки музыки.
Замысел: рядом с треками лежат картинки, названные именами
артистов («CG5.jpg», «GeoffPlaysGuitar.png»). Сервис сопоставляет
нормализованное имя артиста с нормализованным именем файла
(одна и та же sanitize-функция, что и для ожидаемого имени —
«AC/DC» → «AC_DC.jpg», регистр не важен, любое расширение).
Конвейер:
· индекс картинок — реестр fileService (тот же обход, что скан);
  native-restore не рекурсивен → один ленивый refreshImageIndex;
· квадратный кроп 512 (helpers.downscaleImage — тот же, что обложки);
· кэш IndexedDB: ключ artist:<matchKey>:<mtime>:v1 — правка файла
  на диске автоматически пересоздаёт аватар;
· objectURL в памяти с LRU; сброс по событию onyx:covers-invalidated
  (кнопка «Очистить кэш» в настройках чистит и аватары).
resolve() никогда не бросает: нет файла → null, UI показывает
пунктирный аватар и предлагает скопировать ожидаемое имя файла.
ФИКС blob:… ERR_FILE_NOT_FOUND (ленивые <img> в сетке коллекций):
· ДЕДУП параллельных resolve() одного имени (pending по matchKey).
  Раньше front- и back-аватар объединённой группы одновременно
  резолвили одно имя → создавались ДВА objectURL, и memPut отзывал
  тот, что уже стоял в <img> → 404 при отложенной lazy-загрузке.
  Теперь конкурентные вызовы делят один URL;
· БЕЗОПАСНЫЙ revoke: URL, ещё присутствующий в каком-то <img>
  документа, не отзывается мгновенно — откладывается (grace), чтобы
  ленивая загрузка успела дочитать картинку.
ИЗМЕНЕНО (декомпозиция коллекций): добавлен АДДИТИВНЫЙ метод
resolveGroup(names, {count, isStale}) — перебор имён участников
объединённой группы. Прежде этот цикл был написан трижды
(artistView.resolveGroupAvatar/paintAvatar, listView.artistFrontUrl/
artistBackUrl, mergeDialog.avatarOf). Порядок имён = приоритет,
дедуп и grace-revoke остаются внутри resolve() — параллельных
objectURL новый метод не создаёт.
НОВОЕ: АВАТАР ПО СВЯЗКЕ ПРОФИЛЕЙ (строго opt-in).
Проблема: у объединённого профиля («SquigglyDigg» + «Hailey Lain»)
файл-аватар есть только у одного участника. В редакторе тегов чип и
подсказка второго ника оставались пустыми: резолв был СТРОГИМ
(«файл с этим именем»), про объединение он не знал.
Теперь:
· resolve(artist, {linked:true}) — если своего файла нет, берём
  группу artistMergeService.groupOf(key) и перебираем её имена в
  том же порядке, что герой профиля (отображаемое имя, затем
  участники). Первый найденный аватар и есть аватар связки;
· ДЕФОЛТ linked:false. resolveGroup зовёт строгий resolveOwn,
  поэтому передний и задний слоты duo НЕ могут показать одну и ту
  же картинку — недавний фикс «пустая задняя пластина честна»
  сохранён;
· hasFile(name) — дешёвая проверка наличия файла по индексу, БЕЗ
  создания objectURL (нужна шторке «Аватары профилей»).
Циклов нет: artistMergeService не импортирует этот сервис, а связь
fileService → collectionService динамическая (file/io.js).
============================================================ */
import db from '../utils/db.js';
import store from '../store.js';
import fileService from './fileService.js';
import mergeService from './artistMergeService.js';
import { downscaleImage, isImage, baseName } from '../utils/helpers.js';
import { artistKey } from '../utils/credits.js';
import { sanitizeFileName } from '../utils/loader.js';

const PREFIX = 'artist:';
const VERSION = 'v1';
const SIZE = 512;
const MEM_CAP = 160;
const REVOKE_GRACE_MS = 45000;   // отложенный revoke для URL, ещё стоящих в DOM

const mem = new Map();        // matchKey → { url, idbKey, mtime }
const pending = new Map();    // matchKey → Promise<rec|null> (дедуп параллельных resolve)
const deferred = new Map();   // url → timer отложенного revoke
let index = new Map();        // matchKey(baseName файла) → entry
let builtFor = null;          // ссылка на library.source построенного индекса
let building = null;
let triedRefresh = false;

/** Ключ сопоставления: sanitize + lowercase (одна функция для файла и артиста). */
export function matchKey(name) {
  return sanitizeFileName(String(name || '')).toLowerCase();
}

/** Имя файла, которое приложение будет читать для артиста. */
export function expectedFileName(name) {
  return sanitizeFileName(String(name || '')) + '.jpg';
}

async function ensureIndex() {
  const source = store.get().library.source;
  if (builtFor === source) return index;
  if (building) return building;
  triedRefresh = false;
  building = (async () => {
    let entries = fileService.imageEntries();
    if (!entries.length && source && source.kind === 'native' && !triedRefresh) {
      triedRefresh = true;
      try {
        await fileService.refreshImageIndex();
        entries = fileService.imageEntries();
      } catch (e) { console.warn('[Avatars] обход папки не удался:', e && e.message); }
    }
    const map = new Map();
    for (const e of entries) {
      if (!e || !isImage(e.name)) continue;
      const k = matchKey(baseName(e.name));
      if (k && !map.has(k)) map.set(k, e);
    }
    index = map;
    builtFor = source;
    console.log(`[Avatars] индекс картинок: ${map.size} имён из ${entries.length} файлов`);
    return map;
  })().finally(() => { building = null; });
  return building;
}

/* URL ещё стоит в каком-то <img> (ленивая загрузка могла отложить
   fetch) — мгновенный revoke дал бы ERR_FILE_NOT_FOUND. Откладываем. */
function inDom(url) {
  try { return !!document.querySelector('img[src="' + url + '"]'); }
  catch (_) { return false; }
}

function releaseUrl(url) {
  if (!url) return;
  if (inDom(url)) {
    if (deferred.has(url)) return;
    const timer = setTimeout(() => {
      deferred.delete(url);
      try { URL.revokeObjectURL(url); } catch (_) { /* noop */ }
    }, REVOKE_GRACE_MS);
    deferred.set(url, timer);
    return;
  }
  try { URL.revokeObjectURL(url); } catch (_) { /* noop */ }
}

function memPut(k, rec) {
  const prev = mem.get(k);
  if (prev && prev.url && prev.url !== rec.url) releaseUrl(prev.url);
  mem.set(k, rec);
  while (mem.size > MEM_CAP) {
    const first = mem.keys().next().value;
    const old = mem.get(first);
    if (old && old.url) releaseUrl(old.url);
    mem.delete(first);
  }
}

/* Сборка записи (IndexedDB → файл → кроп → objectURL). Вызывается
   только через дедуп pending — один objectURL на имя за раз. */
async function buildRec(k, entry, mtime, name) {
  const idbKey = PREFIX + k + ':' + mtime + ':' + VERSION;
  let blob = null;
  try {
    const rec = await db.covers.get(idbKey);
    blob = rec && rec.blob;
  } catch (e) { console.warn('[Avatars] чтение кэша:', e && e.message); }
  if (!blob) {
    const src = await fileService.imageBlob(entry);
    if (!src || !src.size) return null;
    blob = await downscaleImage(src, SIZE);
    try { await db.covers.put(idbKey, blob); }
    catch (e) { console.warn('[Avatars] кэш не записан:', e && e.message); }
    console.log('[Avatars] аватар сохранён:', name, '→', entry.name);
  }
  /* Пока читали/кропили, запись могла появиться из другого потока —
     не плодим второй objectURL на то же имя. */
  const again = mem.get(k);
  if (again && again.mtime === mtime) return again;
  const rec = { url: URL.createObjectURL(blob), idbKey, mtime };
  memPut(k, rec);
  return rec;
}

/** СТРОГИЙ резолв: только файл с этим именем. Никогда не бросает. */
async function resolveOwn(name) {
  const k = matchKey(name);
  if (!k) return null;
  try {
    const map = await ensureIndex();
    const entry = map.get(k) || null;
    const mtime = entry ? (entry.mtime || 0) : 0;
    const hit = mem.get(k);
    if (hit && hit.mtime === mtime && entry) return hit;
    if (!entry) return null;
    /* Дедуп: параллельные resolve одного имени делят один objectURL. */
    const shared = pending.get(k);
    if (shared) return shared;
    const job = buildRec(k, entry, mtime, name).finally(() => {
      if (pending.get(k) === job) pending.delete(k);
    });
    pending.set(k, job);
    return job;
  } catch (e) {
    console.warn('[Avatars] resolve:', name, e && e.message);
    return null;
  }
}

/**
 * Имена участников объединённой группы в порядке приоритета аватара:
 * отображаемое имя группы первым (как у героя профиля), затем ключи.
 * Пустой массив — имя не входит ни в одну группу.
 */
async function linkedNames(name) {
  const key = artistKey(name);
  if (!key) return [];
  /* Группы грузятся на boot (collectionService.init). Если редактор
     открыт раньше — догружаем один раз; load() идемпотентен и не бросает. */
  if (!mergeService.isLoaded()) {
    try { await mergeService.load(); }
    catch (e) { console.warn('[Avatars] группы профилей не загружены:', e && e.message); return []; }
  }
  const g = mergeService.groupOf(key);
  if (!g) return [];
  const out = [];
  const seen = new Set([key]);
  const push = raw => {
    const n = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!n) return;
    const k = artistKey(n);
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push(n);
  };
  push(g.name);
  (g.keys || []).forEach(push);
  return out;
}

/**
 * { url, idbKey, mtime } | null. Никогда не бросает.
 * artist — объект профиля ({ name, key }) либо строка-имя.
 * opts.linked=true — если своего файла нет, взять аватар участника
 * объединённой группы (чипы/подсказки редактора). Дефолт строгий.
 */
export async function resolve(artist, { linked = false } = {}) {
  if (!artist) return null;
  const name = typeof artist === 'string' ? artist : (artist.name || artist.key || '');
  const own = await resolveOwn(name);
  if (own || !linked) return own;
  try {
    const peers = await linkedNames(name);
    for (const peer of peers) {
      const rec = await resolveOwn(peer);
      if (rec) {
        console.log('[Avatars] аватар по связке профилей:', name, '→', peer);
        return rec;
      }
    }
  } catch (e) {
    console.warn('[Avatars] linked:', name, e && e.message);
  }
  return null;
}

/**
 * Первые count найденных аватаров группы (порядок имён = приоритет).
 * Единая замена трём копиям перебора в вьюхах. Никогда не бросает.
 * ВАЖНО: перебор СТРОГИЙ (resolveOwn) — задний слот duo не имеет
 * права повторить передний аватар.
 * @param {string[]|string} names
 * @param {{count?:number, isStale?:()=>boolean}} o
 * @returns {Promise<Array<{url:string,idbKey:string,mtime:number,name:string}>>}
 */
export async function resolveGroup(names, { count = 1, isStale = null } = {}) {
  const want = Math.max(1, Number(count) || 1);
  const stale = typeof isStale === 'function' ? isStale : () => false;
  const list = Array.isArray(names) ? names : [names];
  const out = [];
  for (const raw of list) {
    if (stale()) break;
    const name = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!name) continue;
    let rec = null;
    try { rec = await resolveOwn(name); }
    catch (e) { console.warn('[Avatars] группа:', name, e && e.message); }
    if (stale()) break;
    if (rec) out.push({ ...rec, name });
    if (out.length >= want) break;
  }
  return out;
}

/** Есть ли в папке файл-аватар этого имени (без создания objectURL). */
export async function hasFile(name) {
  const k = matchKey(name);
  if (!k) return false;
  try {
    const map = await ensureIndex();
    return map.has(k);
  } catch (e) {
    console.warn('[Avatars] hasFile:', name, e && e.message);
    return false;
  }
}

export async function avatarUrl(artist, opts = {}) {
  const r = await resolve(artist, opts);
  return r ? r.url : null;
}

/** Ключ в db.covers — фон профиля может запекаться из аватара. */
export async function avatarKey(artist) {
  const r = await resolve(artist);
  return r ? r.idbKey : null;
}

export function invalidate() {
  for (const r of mem.values()) {
    if (r && r.url) releaseUrl(r.url);
  }
  mem.clear();
  pending.clear();
  index = new Map();
  builtFor = null;
  triedRefresh = false;
  console.log('[Avatars] кэш аватаров сброшен');
}

/* «Очистить кэш» в настройках шлёт это событие — аватары живут там же. */
try { window.addEventListener('onyx:covers-invalidated', invalidate); } catch (_) { /* noop */ }

// TODO: Future Enhancement — ручная привязка файла-аватара через пикер,
// если имя на диске не совпадает с именем артиста.
export default {
  resolve, resolveGroup, avatarUrl, avatarKey, hasFile,
  expectedFileName, matchKey, invalidate,
};