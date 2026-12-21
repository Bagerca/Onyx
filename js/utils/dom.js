// js/utils/dom.js
/* ============================================================
ONYX · DOM-микрохелперы: выборки, экранирование, CSS-escape,
range-слайдер. Выделено из utils/helpers.js (партия A).
ИЗМЕНЕНО (партия U1):
· esc — карта замен вынесена в КОНСТАНТУ модуля: прежний литерал
  создавал объект на каждый заменяемый символ каждого шаблона
  (горячий путь всего UI). Поведение идентично, аллокаций нет;
· cssEscape — единый экранировщик селекторов с fallback для старых
  WebView без CSS.escape (перенесён из sortSheet.cssKey дословно).
  Раньше ~10 мест звали голый CSS.escape; проводка — партия U1b.
· paintRange — ЕДИНЫЙ писатель --p для всех range-слайдеров
  (controls.js, trimmer/region.js), контракт не менялся.
Зависимости: только fn.js (clamp). Обратного импорта helpers здесь
НЕТ — фасад helpers импортирует нас, циклов не возникает.
============================================================ */
import { clamp } from './fn.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/* Карта HTML-замен — константа модуля: ноль аллокаций на символ. */
const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ESC_MAP[c]);
}

/** CSS.escape есть не во всех WebView — селектор ключа не должен падать. */
export function cssEscape(key) {
  try { return CSS.escape(key); }
  catch (_) { return String(key).replace(/["\\]/g, '\\$&'); }
}

/** Заполнение range-слайдера через --p (единый источник). */
export function paintRange(input, pct) {
  if (!input) return;
  input.style.setProperty('--p', clamp(pct, 0, 100) + '%');
}

export default { $, $$, esc, cssEscape, paintRange };