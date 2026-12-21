// js/utils/fn.js
/* ============================================================
ONYX · Чистые микро-функции общего назначения.
Выделено из utils/helpers.js (рефакторинг, партия A): файл держал
~10 обязанностей сразу — теперь helpers.js фасад-реэкспорт, а
каждая группа живёт отдельно. Здесь: clamp / sleep / debounce /
listEquals.
Модуль НИЧЕГО не импортирует (нулевой уровень графа зависимостей),
поэтому на него ссылается dom.js и его могут брать любые сервисы
без риска циклических импортов.
ПОВЕДЕНИЕ 1:1: тела функций перенесены дословно.
ИЗМЕНЕНО (партия U1b): listEquals больше не «мёртвый» экспорт —
editor/draft.sameList (дословная копия этого сравнения) удалена,
черновик редактора импортирует listEquals через фасад helpers.
Правило сравнения списков имён теперь одно на приложение.
============================================================ */
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export function debounce(fn, ms) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
/** Сравнение списков имён без учёта регистра. */
export function listEquals(a, b) {
  const x = a || [], y = b || [];
  if (x.length !== y.length) return false;
  return x.every((v, i) => String(v).toLowerCase() === String(y[i]).toLowerCase());
}
export default { clamp, sleep, debounce, listEquals };