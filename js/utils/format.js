// js/utils/format.js
/* ============================================================
ONYX · Форматирование значений для UI: время, байты, collator.
Выделено из utils/helpers.js (партия A). helpers.js стал фасадом-
реэкспортом — пути импорта потребителей не менялись.
collator — ЕДИНЫЙ источник локального сравнения строк (ru,
numeric): его берут sorters / search / shuffle / artistOrder /
importByTag / mergeDialog. Правило сравнения менять только здесь.
ПОВЕДЕНИЕ 1:1: прочерки '—:—' / '—' для невалидных значений,
формат с десятыми (fmtTimeFine для триммера) — дословно.
Модуль чистый: ничего не импортирует.
============================================================ */

export function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '—:—';
  const s = Math.floor(sec % 60), m = Math.floor(sec / 60) % 60, h = Math.floor(sec / 3600);
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
}

/** Время с десятыми: точная подгонка границ фрагмента (0:12.4). */
export function fmtTimeFine(sec) {
  const v = Math.max(0, Number(sec) || 0);
  const h = Math.floor(v / 3600);
  const m = Math.floor(v / 60) % 60;
  const s = Math.floor(v % 60);
  const d = Math.floor((v - Math.floor(v)) * 10);
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0') + '.' + d;
}

export function fmtBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '—';
  const u = ['Б', 'КБ', 'МБ', 'ГБ']; let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return n.toFixed(i ? 1 : 0) + ' ' + u[i];
}

export const collator = new Intl.Collator('ru', { sensitivity: 'base', numeric: true });

export default { fmtTime, fmtTimeFine, fmtBytes, collator };