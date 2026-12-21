// js/services/tags/coverHi.js
/* ============================================================
ONYX · Политика HI-качества обложки (оригинал для большого экрана).
Выделено из tags/coverService.js (партия E). Здесь ТОЛЬКО HI:
кэш отказов по скоупу, дедуп параллельных запросов, деградация
на превью. Извлечение оригинала и SD-ступень ИНЪЕКТИРУЮТСЯ.
ФИКС «плеер навсегда на мыле» сохранён ДОСЛОВНО:
· hiFailed скоупится по id + coverKey (смена обложки = новый шанс),
  а не по голому track.id — иначе один неудачный заход приковывал
  трек к 300px превью до перезапуска;
· reset() зовётся по событию onyx:covers-invalidated вместе с
  чисткой SD-кэша;
· forget(id) снимает отказы и незавершённые работы трека (после
  замены обложки в редакторе).
Порядок прежний: превью (гарантирует coverKey) → HI-кэш → оригинал
из файла → putCoverHi → hiUrl. Нет оригинала — остаёмся на превью.
============================================================ */
import { hiUrl, putCoverHi } from './coverCache.js';

/**
 * @param {Object} deps
 * @param {(track:Object)=>Promise<string|null>} deps.ensurePreview SD-ступень
 * @param {(track:Object)=>void} deps.healKey лечение повреждённого coverKey
 * @param {(track:Object)=>Promise<Blob|null>} deps.readOriginal оригинал из файла
 */
export function createHiPolicy({ ensurePreview, healKey, readOriginal }) {
  const hiPending = new Map();
  const hiFailed = new Set();   // `${id}:${coverKey}` — не просто id
  const scopeOf = (id, key) => id + ':' + (key || 'none');

  async function ensureHi(track) {
    if (!track || !track.id) return null;
    let preview = null;
    try {
      preview = await ensurePreview(track);
      healKey(track);
      const key = track.coverKey;
      if (!key) return preview;
      const cached = await hiUrl(key);
      if (cached) return cached;
      const scope = scopeOf(track.id, key);
      if (hiFailed.has(scope)) return preview;
      const shared = hiPending.get(scope);
      if (shared) {
        try { await shared; } catch (_) { /* noop */ }
        return (await hiUrl(key)) || preview;
      }
      const job = (async () => {
        const original = await readOriginal(track);
        if (!original || !original.size) {
          hiFailed.add(scope);
          console.log('[Tags] оригинал обложки не извлечён, остаюсь на превью:', track.name);
          return null;
        }
        await putCoverHi(key, original);
        return hiUrl(key);
      })();
      hiPending.set(scope, job);
      try {
        const url = await job;
        return url || preview;
      } finally {
        hiPending.delete(scope);
      }
    } catch (e) {
      console.warn('[Tags] ensureCoverHi:', track && track.name, e && e.message);
      return preview;
    }
  }

  /** Явный сброс отказов трека (например, после замены обложки). */
  function forget(id) {
    if (!id) return;
    for (const scope of [...hiFailed]) if (scope.startsWith(id + ':')) hiFailed.delete(scope);
    for (const scope of [...hiPending.keys()]) if (scope.startsWith(id + ':')) hiPending.delete(scope);
  }

  function reset() { hiFailed.clear(); hiPending.clear(); }

  return { ensureHi, forget, reset };
}

export default { createHiPolicy };