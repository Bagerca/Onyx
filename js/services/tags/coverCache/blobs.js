// js/services/tags/coverCache/blobs.js
/* ============================================================
ONYX · Блобы обложек: IndexedDB + даунскейл + дедуп записи.
Выделено из tags/coverCache.js. Здесь всё, что читает/пишет
db.covers, и композиция с памятью (urls.js) и отметками (tried.js).
ДВА УРОВНЯ КАЧЕСТВА (сохранено):
· SD — превью COVER_SIZE=512, единый размер для скана и редактора
  (раньше скан клал 300, редактор 512 → «заменю той же картинкой —
  стало нормально»);
· HI — оригинал байт-в-байт; даунскейл до 1200 только если блоб
  больше 2.5 МБ (защита памяти на большом экране плеера).
Гарантии прежние, ДОСЛОВНО:
· дедуп параллельных putCover по ключу (putting), force обходит его;
· без force повтор не перезаписывает: память → IndexedDB → возврат;
· после записи bust(key) снимает старые URL, затем кладётся новый;
· deleteCover удаляет SD + HI + запечённые фоны (bd2: и легаси bd:);
· migrate переносит SD и HI на новый ключ и удаляет старый;
· invalidateCovers сбрасывает память, отметки, очередь записи и
  фоны, затем шлёт 'onyx:covers-invalidated' (coverService сбрасывает
  свои hiFailed/hiPending, artistAvatarService — свои аватары).
============================================================ */
import db from '../../../utils/db.js';
import appStore from '../../../store.js';
import { downscaleImage } from '../../../utils/helpers.js';
import { clearBackdropCache, BD_CACHE_PREFIX } from '../../../utils/backdrop.js';
import { audit } from '../../../utils/audit.js';
import { COVER_KEY_VERSION, usable, normalizeKey, keyFrom, hiKeyOf, isFreshCoverKey } from './keys.js';
import * as urls from './urls.js';
import { untried, clearTried, triedCount } from './tried.js';

export const COVER_SIZE = 512;            // единый размер превью для всех путей
export const COVER_HI_SIZE = 1200;        // потолок для очень тяжёлых оригиналов
const HI_MAX_BYTES = 2.5 * 1024 * 1024;

const putting = new Map();                // ключ → Promise (дедуп параллельных put)
let putCount = 0, dedupCount = 0;

/* ---------- чтение ---------- */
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
  const hit = urls.peekSd(key);
  if (hit) return hit;
  const blob = await getBlob(key);
  if (!blob) return null;
  return urls.pushUrl(key, URL.createObjectURL(blob));
}

export async function hiUrl(trackOrKey) {
  const hk = hiKeyOf(trackOrKey);
  if (!hk) return null;
  const hit = urls.peekHi(hk);
  if (hit) return hit;
  const blob = await getBlob(hk);
  if (!blob) return null;
  return urls.pushHi(hk, URL.createObjectURL(blob));
}

/* ---------- запись превью ---------- */
async function doPutCover(key, trackOrKey, blob, { size = COVER_SIZE, force = false } = {}) {
  try {
    if (!force) {
      if (urls.hasSd(key)) {
        dedupCount++;
        urls.peekSd(key);   // отмена отложенного revoke + LRU-touch
        return key;
      }
      const rec = await db.covers.get(key);
      if (rec && rec.blob && rec.blob.size) {
        dedupCount++;
        urls.pushUrl(key, URL.createObjectURL(rec.blob));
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
    urls.bust(key);
    urls.pushUrl(key, URL.createObjectURL(out));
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
  if (!force && urls.touchHi(hk)) return hk;
  try {
    let out = blob, note = 'as-is';
    if (blob.size > HI_MAX_BYTES) {
      try { out = await downscaleImage(blob, COVER_HI_SIZE); note = 'downscaled'; }
      catch (e) { console.warn('[Tags] HI даунскейл не удался, кладу оригинал:', e && e.message); out = blob; }
    }
    await db.covers.put(hk, out);
    urls.bustHi(trackOrKey);
    urls.pushHi(hk, URL.createObjectURL(out));
    audit('cover.putHi', { key: hk, size: out.size, note });
    console.log('[Tags] обложка в оригинальном качестве:', hk, out.size, 'Б', note);
    return hk;
  } catch (e) {
    console.error('[Tags] putCoverHi провалился:', hk, e && e.message);
    return null;
  }
}

/* ---------- удаление и перенос ---------- */
/** Удаляет SD, HI и запечённые фоны этого ключа. */
export async function deleteCover(key) {
  if (!usable(key)) return;
  urls.bust(key);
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

/** Персист coverKey трека (Store — источник правды). */
export async function persistTrack(id) {
  try {
    const fresh = appStore.findTrack(id);
    if (fresh) await db.tracks.putMany([fresh]);
  } catch (e) {
    console.warn('[Tags] persist coverKey:', e && e.message);
  }
}

/* ---------- полный сброс ---------- */
export function invalidateCovers() {
  urls.clearUrls();
  clearTried();
  putting.clear();
  try { clearBackdropCache(); }
  catch (e) { console.warn('[Tags] сброс фонов:', e && e.message); }
  /* coverService слушает это событие и сбрасывает свои hiFailed/hiPending —
     иначе трек навсегда оставался бы на превью после чистки кэша. */
  try { window.dispatchEvent(new CustomEvent('onyx:covers-invalidated')); } catch (_) { /* noop */ }
  console.log('[Tags] кэш обложек (SD+HI) и фонов сброшен');
}

export function stats() {
  const u = urls.stats();
  return {
    sd: u.sd, hi: u.hi, tried: triedCount(),
    puts: putCount, dedup: dedupCount, pendingRevoke: u.pendingRevoke,
    cap: u.cap, hiCap: u.hiCap, size: COVER_SIZE, version: COVER_KEY_VERSION,
  };
}

/* untried реэкспортируется для коммита обложки (tagWriter/saveFlow). */
export { untried };

// TODO: Future Enhancement — pin обложек текущей очереди против LRU.
export default {
  COVER_SIZE, COVER_HI_SIZE,
  getBlob, getHiBlob, coverUrl, hiUrl,
  putCover, putCoverHi, deleteCover, migrate,
  persistTrack, invalidateCovers, stats,
};