// js/components/player/urlCache.js
/* ============================================================
ONYX · Кэш blob-URL плеера по ВЕРСИИ файла (id:mtime:size).
Зачем ключ по версии: File от showDirectoryPicker — ленивая
ссылка на диск со снапшотом mtime/size; после перезаписи файла
(редактор тегов, обрезка) старый URL становится нечитаемым, а
ключ по одному id не менялся → трек переставал играть.

Гарантии:
· живой источник (<audio src>) НИКОГДА не отзывается — за это
  отвечает хук getLiveSrc(), владелец audio — html5Engine;
· LRU на URL_CAP=30 не вытесняет текущий трек;
· invalidate(id) снимает ВСЕ версии трека; clear() просит фасад
  забыть незавершённое восстановление (onClear);
· dropStale(id, keepKey) — точечная чистка устаревших версий.

ИЗМЕНЕНО (утечка при перечитывании после правки тегов): раньше
URL живого <audio> пропускался revoke, но запись из кэша всё равно
удалялась — отзываться было уже некому, и каждая связка
«сохранил теги → reloadCurrent» оставляла мёртвый blob навсегда.
Теперь такой URL уходит в pendingRevoke и отзывается на следующей
операции кэша, как только перестал быть живым источником. Инвариант
«живой src не трогаем» сохранён дословно.
============================================================ */
import store from '../../store.js';
import fileService from '../../services/fileService.js';

const URL_CAP = 30;
const P = () => store.get().player;

/**
 * @param {Object} o
 * @param {()=>string|null} o.getLiveSrc  текущий src живого <audio>
 * @param {()=>void} [o.onClear]          фасад сбрасывает recovering
 */
export function createUrlCache({ getLiveSrc, onClear = () => {} }) {
  const cache = new Map();          // `${id}:${mtime}:${size}` → { url, id }
  const pendingRevoke = new Set();  // были живыми в момент invalidate — ждём смены src

  function keyOf(track) {
    return `${track.id}:${track.mtime || 0}:${track.size || 0}`;
  }

  function liveSrc() {
    try { return getLiveSrc(); } catch (_) { return null; }
  }

  function hardRevoke(url) {
    pendingRevoke.delete(url);
    try { URL.revokeObjectURL(url); } catch (_) { /* noop */ }
  }

  function revoke(url) {
    if (!url || !url.startsWith('blob:')) return;
    if (url === liveSrc()) { pendingRevoke.add(url); return; }   // живой источник не трогаем
    hardRevoke(url);
  }

  /* Всё, что перестало быть живым источником, добираем здесь. */
  function sweepPending() {
    if (!pendingRevoke.size) return;
    const live = liveSrc();
    let n = 0;
    for (const url of [...pendingRevoke]) {
      if (url === live) continue;
      hardRevoke(url);
      n++;
    }
    if (n) console.log('[Player] отозваны устаревшие blob-URL после смены источника:', n);
  }

  /** Все версии трека вон из кэша (файл изменился / переименован). */
  function invalidate(id) {
    sweepPending();
    if (!id) return 0;
    let n = 0;
    for (const [key, rec] of [...cache]) {
      if (rec.id !== id) continue;
      revoke(rec.url);
      cache.delete(key);
      n++;
    }
    if (n) console.log('[Player] blob-URL сброшен для трека:', id, '(' + n + ')');
    return n;
  }

  function clear() {
    for (const rec of cache.values()) revoke(rec.url);
    cache.clear();
    sweepPending();
    try { onClear(); } catch (e) { console.warn('[Player] cache onClear', e && e.message); }
  }

  function trim() {
    const cur = P().currentId;
    while (cache.size > URL_CAP) {
      let victim = null;
      for (const [key, rec] of cache) { if (rec.id !== cur) { victim = key; break; } }
      if (!victim) break;
      const rec = cache.get(victim);
      revoke(rec.url);
      cache.delete(victim);
    }
  }

  /** Устаревшие версии этого же трека, кроме актуальной. */
  function dropStale(id, keepKey) {
    sweepPending();
    if (!id) return 0;
    let n = 0;
    for (const [k, rec] of cache) {
      if (rec.id === id && k !== keepKey) { revoke(rec.url); cache.delete(k); n++; }
    }
    return n;
  }

  async function urlFor(track) {
    sweepPending();
    const key = keyOf(track);
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);          // LRU-touch
      return hit.url;
    }
    invalidate(track.id);           // устаревшие версии этого же трека
    const url = await fileService.playableUrl(track);
    cache.set(key, { url, id: track.id });
    trim();
    return url;
  }

  // TODO: Future Enhancement — pin URL текущей очереди против вытеснения.
  return {
    keyOf, urlFor, invalidate, clear, dropStale,
    size: () => cache.size,
    pending: () => pendingRevoke.size,
  };
}

export default { createUrlCache };