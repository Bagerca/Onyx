// js/services/tags/coverCache.js
/* ============================================================
   ONYX · Кэш обложек: ключи, objectURL, IndexedDB, персист.
   Единственный владелец версии ключа обложки — меняешь версию,
   весь UI автоматически перестаёт доверять старым превью.
   Знает только про хранение; extraction живёт в coverService.
   ============================================================ */

import db from '../../utils/db.js';
import store from '../../store.js';
import { downscaleImage } from '../../utils/helpers.js';
import { clearBackdropCache } from '../../utils/backdrop.js';

export const COVER_KEY_VERSION = 'v3';   // квадрат + подложка вместо чёрной альфы
export const COVER_SIZE = 300;           // сторона превью для UI
const URL_CAP = 160;                     // предел objectURL в памяти

const urlCache = new Map();              // coverKey -> objectURL
const tried = new Set();                 // id с однозначным результатом extraction

export function coverKeyOf(track, mtime = null) {
  const stamp = mtime != null ? mtime : (track.mtime || 0);
  return track.id + ':' + stamp + ':' + COVER_KEY_VERSION;
}

export function isFreshCoverKey(key) {
  return typeof key === 'string' && key.endsWith(':' + COVER_KEY_VERSION);
}

export function pushUrl(key, url) {
  urlCache.set(key, url);
  if (urlCache.size > URL_CAP) {
    const first = urlCache.keys().next().value;
    const u = urlCache.get(first);
    if (u) { try { URL.revokeObjectURL(u); } catch (_) { /* noop */ } }
    urlCache.delete(first);
  }
}

/** Быстрый путь: blob из IndexedDB → objectURL. */
export async function coverUrl(track) {
  if (!track || !track.coverKey) return null;
  if (!isFreshCoverKey(track.coverKey)) return null;
  if (urlCache.has(track.coverKey)) return urlCache.get(track.coverKey);
  try {
    const rec = await db.covers.get(track.coverKey);
    const blob = rec && (rec.blob || (typeof Blob !== 'undefined' && rec instanceof Blob ? rec : null));
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    pushUrl(track.coverKey, url);
    return url;
  } catch (e) {
    console.warn('[Tags] coverUrl:', track.name, e && e.message);
    return null;
  }
}

/** Даунскейл → IndexedDB → objectURL. Возвращает готовый ключ. */
export async function putCover(track, blob, { mtime = null, size = COVER_SIZE } = {}) {
  const small = await downscaleImage(blob, size);
  const key = coverKeyOf(track, mtime);
  await db.covers.put(key, small);
  pushUrl(key, URL.createObjectURL(small));
  return key;
}

export function markTried(id) { tried.add(id); }
export function untried(id) { tried.delete(id); }
export function wasTried(id) { return tried.has(id); }

/** Персист трека после нахождения обложки: coverKey переживает перезапуск. */
export async function persistTrack(id) {
  try {
    const fresh = store.findTrack(id);
    if (fresh) await db.tracks.putMany([fresh]);
  } catch (e) {
    console.warn('[Tags] persist coverKey', e && e.message);
  }
}

export function invalidateCovers() {
  for (const url of urlCache.values()) {
    try { URL.revokeObjectURL(url); } catch (_) { /* noop */ }
  }
  urlCache.clear();
  tried.clear();
  clearBackdropCache();
  console.log('[Tags] кэш обложек и фонов сброшен');
}

export default {
  COVER_KEY_VERSION, COVER_SIZE,
  coverKeyOf, isFreshCoverKey, pushUrl, coverUrl, putCover,
  markTried, untried, wasTried, persistTrack, invalidateCovers
};