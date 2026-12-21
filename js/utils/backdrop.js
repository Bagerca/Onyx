// js/utils/backdrop.js
/* ============================================================
ONYX · Backdrop — ТОНКИЙ ФАСАД (разделение завершено).
Бывший файл на 18 КБ держал пять обязанностей сразу: запекание
blur, резолв/кэш фонов, доминанту, glass-runtime и QA-диагностику.
Теперь здесь только реэкспорты публичного контракта 1:1 +
автозапуск runtime и отладочный глобал.
Потребители импортируют этот путь как раньше — правки не нужны:
components/backdropLayers, components/screenAccent,
services/collections/covers, services/tags/coverCache,
services/tagService, services/trackColorService.

Карта подмодулей (js/utils/backdrop/):
bake.js      гауссов blur в картинку (2 прохода + 9-tap fallback)
dominant.js  доминантный цвет 8×8 (аура, акцент, авто-цвет трека)
resolve.js   память → IndexedDB(bd2:) → load() → bake; LRU, дедуп,
             playerBackdrop, clearBackdropCache, BD_CACHE_PREFIX
runtime.js   критикал + css/player-glass.css + флаг экрана + покрытие
diagnose.js  window.__ONYX_GLASS__.diagnose() — факты о полосе

ИНВАРИАНТЫ:
· зависимости однонаправленные: resolve → bake/runtime;
  dominant и diagnose автономны; обратных импортов нет, циклов нет;
· runtime поднимается ЗДЕСЬ при импорте фасада (как в монолите),
  а не внутри подмодулей — импорт bake.js сам по себе DOM не трогает;
· default-объект повторяет состав ключей прежнего файла;
· поведение запекания, кэша и проверок перенесено дословно.
============================================================ */
import { bakeBackdrop } from './backdrop/bake.js';
import { dominantColor } from './backdrop/dominant.js';
import { resolveBackdrop, playerBackdrop, clearBackdropCache, BD_CACHE_PREFIX } from './backdrop/resolve.js';
import { ensureGlassStyles } from './backdrop/runtime.js';
import { diagnose } from './backdrop/diagnose.js';

/* Именованные экспорты — полный публичный контракт прежнего файла. */
export {
  BD_CACHE_PREFIX,
  bakeBackdrop,
  dominantColor,
  resolveBackdrop,
  playerBackdrop,
  clearBackdropCache,
  ensureGlassStyles,
  diagnose,
};

/* Runtime поднимаем сразу при импорте модуля (как в монолите). */
if (typeof document !== 'undefined' && document.head) ensureGlassStyles();

try {
  window.__ONYX_GLASS__ = {
    diagnose, clearBackdropCache, bakeBackdrop, resolveBackdrop, ensureGlassStyles, BD_CACHE_PREFIX,
  };
} catch (_) { /* noop */ }

console.log('[Backdrop] фасад собран: bake/dominant/resolve/runtime/diagnose');

// TODO: Future Enhancement — палитра из 2–3 доминант для многоцветной ауры.
export default {
  bakeBackdrop, resolveBackdrop, playerBackdrop, dominantColor,
  ensureGlassStyles, clearBackdropCache, diagnose, BD_CACHE_PREFIX,
};