// js/services/tags/coverCache.js
/* ============================================================
ONYX · Кэш обложек: ключи, objectURL, IndexedDB, персист.
ДВА УРОВНЯ КАЧЕСТВА:
· SD — превью 512px (списки, мини-плеер, герой коллекции);
· HI — ОРИГИНАЛ из файла байт-в-байт для большого экрана плеера.

ФИКС «КАЧЕСТВО ПОСТЕПЕННО ХУДЕЕТ»:
1) Было ДВА размера превью: скан клал 300px, редактор — 512px.
   Отсюда «заменю на ту же картинку — стало нормально».
   Теперь COVER_SIZE один для всех путей = 512.
2) Ключи разъезжались: newKey() = Date.now(), coverKeyOf() = mtime.
   Любой рескан промахивался мимо кэша и переизвлекал обложку.
   newKey() теперь ТОЖЕ от mtime — рескан попадает в тот же ключ.
3) COVER_KEY_VERSION = v5: старые 300px-записи (v4) не считаются
   валидными и пересоздаются в 512 автоматически, без ручной чистки.
4) force — для намеренной перезаписи ключа (коммит редактора),
   чтобы идемпотентность не съела новую картинку.
Сохранено: отложенный revoke живых objectURL, дедупликация
параллельных put, перф-зависимые лимиты, удаление SD+HI+фонов.
============================================================ */
import db from '../../utils/db.js';
import store from '../../store.js';
import perf from '../../utils/perf.js';
import { downscaleImage } from '../../utils/helpers.js';
import { clearBackdropCache, BD_CACHE_PREFIX } from '../../utils/backdrop.js';
import { audit } from '../../utils/audit.js';

export const COVER_KEY_VERSION = 'v5';
export const COVER_SIZE = 512;            // единый размер превью для всех путей
export const COVER_HI_SIZE = 1200;        // потолок для очень тяжёлых оригиналов
const HI_MAX_BYTES = 2.5 * 1024 * 1024;
const REVOKE_GRACE_MS = 60000;
/* Читаем ТОЛЬКО текущую версию: v4 (300px) подлежит переизвлечению. */
const READABLE_VERSIONS = new Set(['v5']);

const urlCache = new Map();
const hiUrls = new Map();
const tried = new Set();
const putting = new Map();
const reviving = new Map();
let putCount = 0, dedupCount = 0;

/* ---------- ключи ---------- */
export function coverKeyOf(track, mtime = null) {
  if (!track || typeof track.id !== 'string') return null;
  const stamp = mtime != null ? mtime : (track.mtime || 0);
  return `${track.id}:${stamp}:${COVER_KEY_VERSION}`;
}

/**
 * Ключ после записи файла. СТРОГО от mtime записанного файла —
 * иначе рескан не найдёт кэш и переизвлечёт обложку заново.
 * Вызывающий обязан передать трек с УЖЕ обновлённым mtime.
 */
export function newKey(track) {
  return coverKeyOf(track);
}

export function fallbackKey(track) {
  if (!track || typeof track.id !== 'string') return null;
  return `${track.id}:auto:${COVER_KEY_VERSION}`;
}

export function isFreshCoverKey(key) {
  if (typeof key !== 'string' || !key) return false;
  return READABLE_VERSIONS.has(key.slice(key.lastIndexOf(':') + 1));
}

function usable(key) {
  return typeof key === 'string' && key.length > 0 && key.length < 512;
}

function normalizeKey(trackOrKey, mtime = null) {
  if (typeof trackOrKey === 'string') return trackOrKey || null;
  if (trackOrKey && typeof trackOrKey === 'object') return coverKeyOf(trackOrKey, mtime);
  return null;
}

function keyFrom(trackOrKey) {
  if (typeof trackOrKey === 'string') return usable(trackOrKey) ? trackOrKey : null;
  if (trackOrKey && typeof trackOrKey.coverKey === 'string' && usable(trackOrKey.coverKey)) return trackOrKey.coverKey;
  return null;
}

export function hiKeyOf(trackOrKey) {
  const key = keyFrom(trackOrKey);
  return key ? 'hi:' + key : null;
}

/* ---------- отложенный отзыв objectURL ---------- */
function revokeLater(url) {
  if (!url || typeof url !== 'string' || !url.startsWith('blob:')) return;
  if (reviving.has(url)) return;
  const timer = setTimeout(() => {
    reviving.delete(url);
    try { URL.revokeObjectURL(url); } catch (_) { /* noop */ }
  }, REVOKE_GRACE_MS);
  reviving.set(url, timer);
}

function cancelRevoke(url) {
  const timer = reviving.get(url);
  if (timer) { clearTimeout(timer); reviving.delete(url); }
}

function touchKey(map, key) {
  const v = map.get(key);
  if (v === undefined) return;
  map.delete(key);
  map.set(key, v);
}

function urlCap() {
  const tier = perf.getTier();
  return tier === 'low' ? 220 : tier === 'mid' ? 420 : 800;
}

function hiUrlCap() {
  const tier = perf.getTier();
  return tier === 'low' ? 4 : tier === 'mid' ? 8 : 12;
}

function pushInto(map, cap, key, url) {
  const prev = map.get(key);
  if (prev === url) { cancelRevoke(url); touchKey(map, key); return url; }
  if (prev) revokeLater(prev);
  cancelRevoke(url);
  map.set(key, url);
  while (map.size > cap) {
    const first = map.keys().next().value;
    if (first === key) break;
    const u = map.get(first);
    if (u) revokeLater(u);
    map.delete(first);
  }
  return url;
}

export function pushUrl(key, url) {
  if (!usable(key) || !url) return url;
  return pushInto(urlCache, urlCap(), key, url);
}

export function urlFor(key, blob) {
  if (!usable(key) || !blob) return null;
  const hit = urlCache.get(key);
  if (hit) { cancelRevoke(hit); touchKey(urlCache, key); return hit; }
  return pushUrl(key, URL.createObjectURL(blob));
}

export function bustHi(trackOrKey) {
  const hk = hiKeyOf(trackOrKey);
  if (!hk) return;
  const u = hiUrls.get(hk);
  if (u) revokeLater(u);
  hiUrls.delete(hk);
}

export function bust(key) {
  if (!usable(key)) return;
  const u = urlCache.get(key);
  if (u) revokeLater(u);
  urlCache.delete(key);
  bustHi(key);
}

/* ---------- IndexedDB ---------- */
export async function getBlob(key) {
  if (!usable(key)) return null;
  try {
    const rec = await db.covers.get(key);
    if (!rec) return null;
    if (rec.blob) return rec.blob;
    if (typeof Blob !== 'undefined' && rec instanceof Blob) return rec;
    return null;
  } catch (e) {
    console.warn('[Tags] getBlob:', key, e && e.message);
    return null;
  }
}

export async function getHiBlob(trackOrKey) {
  const hk = hiKeyOf(trackOrKey);
  return hk ? getBlob(hk) : null;
}

export async function coverUrl(trackOrKey) {
  const key = keyFrom(trackOrKey);
  if (!key || !isFreshCoverKey(key)) return null;
  if (urlCache.has(key)) {
    const hit = urlCache.get(key);
    cancelRevoke(hit);
    touchKey(urlCache, key);
    return hit;
  }
  const blob = await getBlob(key);
  if (!blob) return null;
  return pushUrl(key, URL.createObjectURL(blob));
}

export async function hiUrl(trackOrKey) {
  const hk = hiKeyOf(trackOrKey);
  if (!hk) return null;
  if (hiUrls.has(hk)) { touchKey(hiUrls, hk); return hiUrls.get(hk); }
  const blob = await getBlob(hk);
  if (!blob) return null;
  return pushInto(hiUrls, hiUrlCap(), hk, URL.createObjectURL(blob));
}

async function doPutCover(key, trackOrKey, blob, { size = COVER_SIZE, force = false } = {}) {
  try {
    if (!force) {
      if (urlCache.has(key)) {
        dedupCount++;
        const hit = urlCache.get(key);
        cancelRevoke(hit);
        touchKey(urlCache, key);
        return key;
      }
      const rec = await db.covers.get(key);
      if (rec && rec.blob && rec.blob.size) {
        dedupCount++;
        pushUrl(key, URL.createObjectURL(rec.blob));
        console.debug('[Tags] обложка уже в кэше, повтор пропущен:', key);
        return key;
      }
    }

    let out = blob;
    if (typeof trackOrKey !== 'string') {
      try { out = await downscaleImage(blob, size); }
      catch (e) { console.warn('[Tags] даунскейл не удался, кладу оригинал:', e && e.message); out = blob; }
    }

    await db.covers.put(key, out);
    bust(key);
    pushUrl(key, URL.createObjectURL(out));
    putCount++;

    if (typeof trackOrKey === 'string' || force) audit('cover.put', { key, size: out.size });
    else console.debug('[Tags] обложка в кэше:', key, out.size, 'Б');
    return key;
  } catch (e) {
    console.error('[Tags] putCover провалился:', key, e && e.message);
    return null;
  }
}

/** Превью COVER_SIZE → IndexedDB → objectURL. Возвращает строковый ключ. */
export function putCover(trackOrKey, blob, opts = {}) {
  if (!blob || !blob.size) return Promise.resolve(null);
  const key = normalizeKey(trackOrKey, opts.mtime != null ? opts.mtime : null);
  if (!usable(key)) {
    console.warn('[Tags] putCover: ключ не построен, обложка пропущена');
    return Promise.resolve(null);
  }
  if (!opts.force) {
    const shared = putting.get(key);
    if (shared) return shared;
  }
  const job = doPutCover(key, trackOrKey, blob, opts)
    .finally(() => { if (putting.get(key) === job) putting.delete(key); });
  putting.set(key, job);
  return job;
}

/** Оригинал для большого экрана: без перекодирования, если он не гигантский. */
export async function putCoverHi(trackOrKey, blob, { force = false } = {}) {
  const hk = hiKeyOf(trackOrKey);
  if (!hk || !blob || !blob.size) return null;
  if (!force && hiUrls.has(hk)) { touchKey(hiUrls, hk); return hk; }
  try {
    let out = blob, note = 'as-is';
    if (blob.size > HI_MAX_BYTES) {
      try { out = await downscaleImage(blob, COVER_HI_SIZE); note = 'downscaled'; }
      catch (e) { console.warn('[Tags] HI даунскейл не удался, кладу оригинал:', e && e.message); out = blob; }
    }
    await db.covers.put(hk, out);
    bustHi(trackOrKey);
    pushInto(hiUrls, hiUrlCap(), hk, URL.createObjectURL(out));
    audit('cover.putHi', { key: hk, size: out.size, note });
    console.log('[Tags] обложка в оригинальном качестве:', hk, out.size, 'Б', note);
    return hk;
  } catch (e) {
    console.error('[Tags] putCoverHi провалился:', hk, e && e.message);
    return null;
  }
}

/** Удаляет SD, HI и запечённые фоны этого ключа. */
export async function deleteCover(key) {
  if (!usable(key)) return;
  bust(key);
  const keys = [key];
  const hk = hiKeyOf(key);
  if (hk) keys.push(hk);
  keys.push(BD_CACHE_PREFIX + key, 'bd:' + key);
  try {
    if (typeof db.covers.deleteMany === 'function') {
      await db.covers.deleteMany(keys);
    } else if (typeof db.covers.delete === 'function') {
      for (const k of keys) await db.covers.delete(k);
    } else {
      console.warn('[Tags] db.covers.delete недоступен — записи останутся в базе');
      return;
    }
    audit('cover.delete', { key, n: keys.length });
    console.log('[Tags] обложка удалена из кэша:', key, '(+' + (keys.length - 1) + ' производных)');
  } catch (e) {
    console.warn('[Tags] deleteCover:', key, e && e.message);
  }
}

export async function migrate(oldKey, nextKey) {
  if (!usable(oldKey) || !usable(nextKey) || oldKey === nextKey) return null;
  const blob = await getBlob(oldKey);
  if (!blob) return null;
  const done = await putCover(nextKey, blob, { force: true });
  if (done) {
    const hi = await getHiBlob(oldKey);
    if (hi) await putCoverHi(nextKey, hi, { force: true });
    await deleteCover(oldKey);
  }
  return done || null;
}

/* ---------- память об отсутствии обложки ---------- */
export function markTried(id) { if (id) tried.add(id); }
export function untried(id) { if (id) tried.delete(id); }
export function wasTried(id) { return tried.has(id); }
export function isTried(id) { return tried.has(id); }

export async function persistTrack(id) {
  try {
    const fresh = store.findTrack(id);
    if (fresh) await db.tracks.putMany([fresh]);
  } catch (e) {
    console.warn('[Tags] persist coverKey:', e && e.message);
  }
}

export function invalidateCovers() {
  for (const url of urlCache.values()) revokeLater(url);
  for (const url of hiUrls.values()) revokeLater(url);
  urlCache.clear();
  hiUrls.clear();
  tried.clear();
  putting.clear();
  try { clearBackdropCache(); } catch (e) { console.warn('[Tags] сброс фонов:', e && e.message); }
  /* coverService слушает это событие и сбрасывает свои hiFailed/hiPending —
     иначе трек навсегда оставался бы на превью после чистки кэша. */
  try { window.dispatchEvent(new CustomEvent('onyx:covers-invalidated')); } catch (_) { /* noop */ }
  console.log('[Tags] кэш обложек (SD+HI) и фонов сброшен');
}

export function stats() {
  return {
    sd: urlCache.size, hi: hiUrls.size, tried: tried.size,
    puts: putCount, dedup: dedupCount, pendingRevoke: reviving.size,
    cap: urlCap(), hiCap: hiUrlCap(), size: COVER_SIZE, version: COVER_KEY_VERSION
  };
}

// TODO: Future Enhancement — pin обложек текущей очереди против LRU.
export default {
  COVER_KEY_VERSION, COVER_SIZE, COVER_HI_SIZE,
  coverKeyOf, newKey, fallbackKey, isFreshCoverKey, hiKeyOf,
  pushUrl, urlFor, bust, bustHi, getBlob, getHiBlob, coverUrl, hiUrl,
  putCover, putCoverHi, deleteCover, migrate,
  markTried, untried, wasTried, isTried, persistTrack, invalidateCovers, stats,
};