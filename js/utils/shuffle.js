// js/utils/shuffle.js
/* ============================================================
ONYX · Детерминированное «Вперемешку» для списков.
Почему не Math.random() в компараторе: такой компаратор
нетранзитивен, Array.sort даёт невоспроизводимый порядок, а
VirtualList пересобирал бы DOM на каждое уведомление Store
(батч тегов, тик плеера) — список «прыгал» бы под пальцем.

Решение: сид + стабильный id → псевдослучайный КЛЮЧ элемента
(helpers.hashId → helpers.mulberry32, тот же приём, что у
visualizerService.signature). Компаратор сравнивает ключи:
· порядок фиксирован, пока сид не сменился (скролл, playing,
  возврат на экран — тот же порядок);
· новый сид = новая перестановка («Ещё раз» в шторке);
· ключи мемоизуются в замыкании: O(n) вычислений на сортировку,
  дальше только чтения Map;
· коллизия ключа разрешается сравнением id — строгий полный
  порядок (транзитивность гарантирована).

Чистый модуль: знает только про helpers, не про Store и DOM.
============================================================ */
import { hashId, mulberry32, collator } from './helpers.js';

/** Новый сид перестановки (каждый явный запрос пользователя). */
export function newShuffleSeed() {
  const rnd = Math.floor(Math.random() * 0x7fffffff);
  return (((Date.now() & 0xffffff) ^ rnd) >>> 0) || 1;
}

/** Псевдослучайный ключ элемента: (сид, id) → 0..1, стабильно. */
export function shuffleKeyOf(id, seed) {
  const s = (Number(seed) >>> 0) || 1;
  const h = hashId(s + ':' + String(id ?? ''));
  const n = parseInt(h.slice(1), 36) || 1;
  return mulberry32(n)();
}

/**
 * Компаратор перемешивания для Array.sort.
 * @param {number} seed  сид перестановки (0 → детерминированный дефолт)
 * @param {(item:any)=>string} [idOf] идентичность элемента (id | key)
 * @returns {(a:any,b:any)=>number}
 */
export function createShuffleCompare(seed = 0, idOf = null) {
  const s = (Number(seed) >>> 0) || 1;
  const keyOf = typeof idOf === 'function'
    ? idOf
    : (it => (it && (it.id ?? it.key)) ?? '');
  const cache = new Map();      // id → ключ (живёт ровно на одну сортировку)
  const rank = it => {
    const id = String(keyOf(it) ?? '');
    let v = cache.get(id);
    if (v === undefined) { v = shuffleKeyOf(id, s); cache.set(id, v); }
    return v;
  };
  return (a, b) => {
    const d = rank(a) - rank(b);
    if (d) return d;
    /* Коллизия хэша: доводим до полного порядка по id. */
    return collator.compare(String(keyOf(a) ?? ''), String(keyOf(b) ?? ''));
  };
}

// TODO: Future Enhancement — детерминированный shuffle очереди плеера
// поверх того же сида (порядок списка = порядок воспроизведения).
export default { newShuffleSeed, shuffleKeyOf, createShuffleCompare };