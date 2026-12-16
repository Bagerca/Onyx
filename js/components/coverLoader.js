// js/components/coverLoader.js
/* ============================================================
ONYX · Единый ленивый конвейер обложек для списков.
Раньше три копии: libraryView.pumpCovers (ключ=coverKey + retry +
self-heal), healthView.pumpCovers (без версионирования), collections
makeLoader. Теперь один источник поверх utils/pool.js.
Гарантии:
· результат годен только для ТЕКУЩЕГО coverKey (правка/удаление
  обложки в редакторе не оставляет старый URL);
· ключ сменился пока грузили — перезапрос с актуальным ключом;
· ограниченный параллелизм (perf.caps().coversConcurrency);
· retry(n) для само-лечения битых objectURL;
· destroy() гасит очередь и кэш (уход с экрана).
============================================================ */
import store from '../store.js';
import tagService from '../services/tagService.js';
import perf from '../utils/perf.js';
import { createPool } from '../utils/pool.js';

export function createCoverLoader({
  fetch = tr => tagService.ensureCover(tr),
  keyOf = tr => (tr && tr.coverKey) || null,
  onPaint = () => {},
  limit = null,
} = {}) {
  const pool = createPool(limit || perf.caps().coversConcurrency);
  const cache = new Map();      // id → { key, url }
  const retries = new Map();    // id → число повторных запросов
  let alive = true;

  /** URL годен только если получен для текущего ключа. */
  function urlFor(tr) {
    const rec = cache.get(tr.id);
    if (!rec) return null;
    return rec.key === keyOf(tr) ? (rec.url || null) : null;
  }
  /** Уже загружено (в т.ч. «обложки нет») для текущего ключа. */
  function has(tr) {
    const rec = cache.get(tr.id);
    return !!rec && rec.key === keyOf(tr);
  }
  function enqueue(tr) {
    if (!alive || !tr) return;
    const key = keyOf(tr);
    cache.set(tr.id, { key, url: null });
    pool.push(
      () => fetch(store.findTrack(tr.id) || tr),
      url => {
        if (!alive) return;
        const fresh = store.findTrack(tr.id) || tr;
        const nowKey = keyOf(fresh);
        // Ключ сменился пока грузили — результат устарел, перезапрашиваем.
        // Исключение: ключа не было вовсе и мы его сами извлекли.
        if (key && nowKey !== key) { cache.delete(tr.id); enqueue(fresh); return; }
        cache.set(tr.id, { key: nowKey, url: url || null });
        if (url) { retries.delete(tr.id); try { onPaint(fresh, url); } catch (e) { console.warn('[CoverLoader] onPaint', e && e.message); } }
      }
    );
  }
  /** Догрузить видимые строки (пропускает уже актуальные). */
  function load(items) {
    for (const tr of (items || [])) if (!has(tr)) enqueue(tr);
  }
  /** Само-лечение битого/отозванного objectURL. true — перезапрос запущен. */
  function retry(tr, max = 3) {
    if (!alive || !tr) return false;
    const n = (retries.get(tr.id) || 0) + 1;
    if (n > max) return false;
    retries.set(tr.id, n);
    cache.delete(tr.id);
    enqueue(tr);
    return true;
  }
  function clear() { pool.clear(); cache.clear(); retries.clear(); }
  function destroy() { alive = false; clear(); }

  return { load, enqueue, urlFor, has, retry, clear, destroy };
}

// TODO: Future Enhancement — pin обложек текущей очереди против вытеснения.
export default { createCoverLoader };