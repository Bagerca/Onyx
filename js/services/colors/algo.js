// js/services/colors/algo.js
/* ============================================================
ONYX · ВЕРСИЯ АЛГОРИТМА АВТО-ЦВЕТА — чистый лист графа зависимостей.
ЗАЧЕМ ОТДЕЛЬНЫЙ ФАЙЛ (фикс падения запуска):
константа COLOR_ALGO жила в colors/sidecar.js, а фасад
trackColorService.js импортировал её оттудаnamed-экспортом.
Достаточно одного неперезаписанного файла (или stale-зеркала
www/ / android/assets), чтобы связка развалилась на этапе
ЛИНКОВКИ ES-модуля, ещё до первого кадра:
  «The requested module './colors/sidecar.js' does not provide
   an export named 'COLOR_ALGO'» — белый экран вместо приложения.
Теперь владелец версии — этот модуль: он не импортирует НИЧЕГО,
поэтому не может ни отстать, ни создать цикл. sidecar реэкспортирует
COLOR_ALGO для совместимости, фасад и bulk берут правило отсюда.

ПРАВИЛА (единый источник, не дублировать в потребителях):
· COLOR_ALGO = 2 — гистограмма оттенков (backdrop/dominant v2);
· записи без поля algo считаются LEGACY_ALGO = 1 (мутный v1);
· autoFresh: auto + тот же coverKey + алгоритм не старше текущего;
· manual НЕ проверяется никогда — ручной цвет вечен.
Модуль чистый: ни DOM, ни Store, ни I/O.
============================================================ */

/** Текущая версия извлечения доминанты. Поднимать при смене алгоритма. */
export const COLOR_ALGO = 2;

/** Записи сайдкара без поля algo (до v2). */
export const LEGACY_ALGO = 1;

/** Версия записи; мусор/отсутствие → legacy. Никогда не бросает. */
export function algoOf(entry) {
  const n = Math.floor(Number(entry && entry.algo));
  return Number.isFinite(n) && n > 0 ? n : LEGACY_ALGO;
}

/**
 * Свежесть AUTO-записи: обложка та же И алгоритм текущий.
 * Ручные цвета сюда не попадают вовсе (их проверяет вызывающий).
 * @param {Object|null} entry запись сайдкара
 * @param {Object|null} track трек из Store
 * @returns {boolean}
 */
export function autoFresh(entry, track) {
  if (!entry || !track || entry.src !== 'auto') return false;
  const key = track.coverKey || null;
  return !!entry.coverKey && entry.coverKey === key && algoOf(entry) >= COLOR_ALGO;
}

/** Auto-запись старого алгоритма — ждёт ленивого/массового пересчёта. */
export function isLegacyAuto(entry) {
  return !!entry && entry.src === 'auto' && algoOf(entry) < COLOR_ALGO;
}

export default { COLOR_ALGO, LEGACY_ALGO, algoOf, autoFresh, isLegacyAuto };