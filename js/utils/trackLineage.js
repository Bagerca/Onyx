// js/utils/trackLineage.js
/* ============================================================
ONYX · Преемственность id трека при переименовании файла.

ЗАЧЕМ: id = hashId(kind:path). Переименование меняет путь →
меняется id. Store.replaceTrack переносит библиотеку, очередь и
currentId, но ЗАПИСИ ИСТОРИИ браузера остаются со старым id:
History API не умеет править чужие записи. Редактор после save
заменяет только СВОЮ запись (/editor/новый), а запись плеера
(#/track/старый) остаётся мёртвой. Back с редактора попадал на
неё, resolveTrack возвращал null, и экран плеера показывал
пустое состояние «Откройте библиотеку…» вместо трека.

Здесь живёт карта oldId → newId. Единственный писатель —
store.replaceTrack (через него идут ВСЕ пути переименования:
редактор, триммер, массовая нормализация). Читатель —
utils/resolveTrack.js: мёртвый id маршрута доводится до живого.

Гарантии:
· цепочки СЖИМАЮТСЯ при записи (всё, что вело на oldId, ведёт
  сразу на newId) — поиск почти всегда O(1), глубина не растёт;
· обход цепочки защищён от циклов и ограничен по глубине;
· sessionStorage переживает перезагрузку вкладки: устаревшая
  закладка/Back после reload тоже резолвится;
· карта ограничена CAP и вытесняется по давности (Map order);
· модуль чистый: не знает ни про Store, ни про DOM-экраны.
============================================================ */
const SS_KEY = 'onyx.trackLineage';
const CAP = 240;
const PERSIST_MS = 300;
const MAX_HOPS = 8;

const map = new Map();      // oldId → newId
let loaded = false;
let timer = 0;

function load() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = sessionStorage.getItem(SS_KEY);
    if (!raw) return;
    const obj = JSON.parse(raw);
    for (const k of Object.keys(obj || {})) {
      const v = obj[k];
      if (typeof v === 'string' && v && v !== k) map.set(k, v);
    }
  } catch (e) {
    console.warn('[Lineage] восстановление карты:', e && e.message);
  }
}

function persist() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = 0;
    try {
      const obj = {};
      for (const [k, v] of map) obj[k] = v;
      sessionStorage.setItem(SS_KEY, JSON.stringify(obj));
    } catch (e) {
      console.warn('[Lineage] запись карты:', e && e.message);
    }
  }, PERSIST_MS);
}

/**
 * Запомнить переименование. Зовётся из store.replaceTrack.
 * @returns {boolean} true — карта изменилась.
 */
export function rememberRename(oldId, newId) {
  load();
  const a = String(oldId || '');
  const b = String(newId || '');
  if (!a || !b || a === b) return false;
  /* Сжимаем цепочки: прежние ссылки на oldId ведём сразу на newId. */
  for (const [k, v] of map) if (v === a) map.set(k, b);
  map.set(a, b);
  while (map.size > CAP) map.delete(map.keys().next().value);
  persist();
  console.log('[Lineage] преемственность id:', a, '→', b);
  return true;
}

/** Живой (последний известный) id для любого прежнего id. */
export function currentIdOf(id) {
  load();
  let cur = String(id || '');
  if (!cur) return null;
  const seen = new Set([cur]);
  for (let i = 0; i < MAX_HOPS; i++) {
    const next = map.get(cur);
    if (!next || seen.has(next)) break;
    seen.add(next);
    cur = next;
  }
  return cur;
}

/** true — id известен как устаревший (есть преемник). */
export function isStaleId(id) {
  const cur = currentIdOf(id);
  return !!cur && cur !== String(id || '');
}

export function stats() { load(); return { size: map.size, cap: CAP }; }

export function clearLineage() {
  load();
  map.clear();
  if (timer) { clearTimeout(timer); timer = 0; }
  try { sessionStorage.removeItem(SS_KEY); } catch (_) { /* noop */ }
  console.log('[Lineage] карта преемственности очищена');
}

// TODO: Future Enhancement — персист в db.kv для переживания сессии
// (сейчас sessionStorage: Back/reload в пределах вкладки покрыты).
export default { rememberRename, currentIdOf, isStaleId, stats, clearLineage };