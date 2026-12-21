// js/utils/backdrop/resolve.js
/* ============================================================
ONYX · ЕДИНАЯ точка получения фона: память → IndexedDB(bd2:) →
load() → запекание. Выделено из utils/backdrop.js.
Потребители: плеер (tagService.backdropUrl → playerBackdrop),
деталь альбома и профиль исполнителя
(services/collections/covers.backdropUrl).
Гарантии прежние:
· дедуп параллельных запросов по ключу (bdPending);
· LRU objectURL (cap 24) с revoke вытесненных;
· отказ запекания → сырой objectURL с prebaked:false
  (вызывающий вешает .is-raw blur);
· clearBackdropCache() — кнопка «Очистить кэш» в настройках
  (зовётся из tags/coverCache.invalidateCovers).
BD_CACHE_PREFIX — владелец ключа запечённых фонов; coverCache
удаляет по нему производные записи вместе с SD/HI.
============================================================ */
import db from '../db.js';
import { bakeBackdrop } from './bake.js';
import { ensureGlassStyles } from './runtime.js';

export const BD_CACHE_PREFIX = 'bd2:';
const URL_CACHE_CAP = 24;   // сколько blob-URL фонов держим в памяти

/* coverKey → { url, prebaked } */
const bdUrls = new Map();
/* coverKey → Promise (дедупликация параллельных запросов) */
const bdPending = new Map();

function finish(key, url, prebaked) {
  const res = { url, prebaked };
  if (key) {
    bdUrls.set(key, res);
    if (bdUrls.size > URL_CACHE_CAP) {
      const first = bdUrls.keys().next().value;
      const old = bdUrls.get(first);
      if (old && old.url) { try { URL.revokeObjectURL(old.url); } catch (_) { /* noop */ } }
      bdUrls.delete(first);
    }
  }
  return res;
}

/**
 * @param {{key: string|null, load: () => Promise<Blob|null>}} o
 *   key  — coverKey источника (кэш и дедуп); null = без кэша.
 *   load — достаёт Blob-исходник, если кэша нет.
 * @returns {Promise<{url: string, prebaked: boolean}|null>}
 */
export async function resolveBackdrop({ key = null, load }) {
  ensureGlassStyles();
  if (key && bdUrls.has(key)) return bdUrls.get(key);
  if (key && bdPending.has(key)) return bdPending.get(key);

  const job = (async () => {
    try {
      if (key) {
        try {
          const rec = await db.covers.get(BD_CACHE_PREFIX + key);
          if (rec && rec.blob) return finish(key, URL.createObjectURL(rec.blob), true);
        } catch (e) { console.warn('[Backdrop] чтение кэша:', e && e.message); }
      }

      let blob = null;
      try { blob = typeof load === 'function' ? await load() : null; }
      catch (e) { console.warn('[Backdrop] исходник обложки недоступен:', e && e.message); }
      if (!blob || !blob.size) return null;

      try {
        const baked = await bakeBackdrop(blob);
        if (key) {
          try { await db.covers.put(BD_CACHE_PREFIX + key, baked); }
          catch (e) { console.warn('[Backdrop] кэш не записан:', e && e.message); }
        }
        return finish(key, URL.createObjectURL(baked), true);
      } catch (e) {
        console.warn('[Backdrop] запекание не удалось, отдаю сырую обложку:', e && e.message);
        return finish(key, URL.createObjectURL(blob), false);
      }
    } finally {
      if (key) bdPending.delete(key);
    }
  })();

  if (key) bdPending.set(key, job);
  return job;
}

/** Фон для трека (обёрка над resolveBackdrop; фасад tagService). */
export async function playerBackdrop(track, { ensureCover } = {}) {
  if (!track || typeof ensureCover !== 'function') return null;
  let srcUrl = null;
  try { srcUrl = await ensureCover(track); }
  catch (e) { console.warn('[Backdrop] ensureCover:', e && e.message); }
  const key = track.coverKey || null;
  if (!srcUrl && !key) return null;
  return resolveBackdrop({
    key,
    load: async () => {
      if (srcUrl) return (await fetch(srcUrl)).blob();
      const rec = key ? await db.covers.get(key) : null;
      return rec && rec.blob ? rec.blob : null;
    },
  });
}

/** Полный сброс кэша фонов (кнопка «очистить кэш» в настройках). */
export function clearBackdropCache() {
  for (const rec of bdUrls.values()) {
    if (rec && rec.url) { try { URL.revokeObjectURL(rec.url); } catch (_) { /* noop */ } }
  }
  bdUrls.clear();
  bdPending.clear();
  console.log('[Backdrop] кэш фонов сброшен');
}

export default { resolveBackdrop, playerBackdrop, clearBackdropCache, BD_CACHE_PREFIX };