// js/utils/random.js
/* ============================================================
ONYX · Идентификаторы и детерминированный RNG.
Выделено из utils/helpers.js (партия A) ДОСЛОВНО.
ВНИМАНИЕ — ЗАМОРОЖЕННЫЕ АЛГОРИТМЫ:
· hashId (DJB2) строит id треков из kind:path и ключи shuffle/
  visualizer-сигнатур. Id персистятся в IndexedDB, очередях и
  записях истории — менять алгоритм НЕЛЬЗЯ (сломает библиотеку);
· mulberry32 — детерминированный RNG (shuffle.js, signature
  visualizerService): тот же сид обязан давать ту же последовательность.
uid — неперсистентные id коллекций/групп (Date.now + random).
ПОВЕДЕНИЕ 1:1. Модуль ничего не импортирует.
============================================================ */

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function hashId(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return 't' + h.toString(36);
}

/* Детерминированный RNG для генеративного контента */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export default { uid, hashId, mulberry32 };