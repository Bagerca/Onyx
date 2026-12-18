// js/utils/trackFileName.js
/* ============================================================
ONYX · Канон имени файла трека — ЕДИНЫЙ источник правила.
Дословный перенос логики editorView (autoName + sanitizeName):
· формат «Исполнитель — Название.ext»; авторы через запятую,
  БЕЗ фитов (parseCredits().artists — как в редакторе);
· запрещённые символы \ / : * ? " < > | → ПРОБЕЛ (не подчёрк,
  как в loader.sanitizeFileName — там другое правило, не путать);
· схлопывание пробелов, расширение через helpers.ensureExt;
· fallback-строки те же, что в редакторе: «Без исполнителя» /
  «Без названия» (существующий хардкод редактора сохранён ради
  совпадения имён; i18n здесь намеренно не используется).
Потребители: editorView.autoName (черновик) и services/renameService
(массовая нормализация). Менять правило имени — только здесь.
Единственное micro-улучшение: пробельное название нормализуется
в «Без названия» (редактор в этом вырожденном случае собирал
«Исполнитель —» с пустым хвостом) — оба пути теперь согласованы.
============================================================ */
import { ensureExt, trackExt } from './helpers.js';
import { parseCredits } from './credits.js';

/** Запрещённые символы → пробел, схлопывание пробелов, ensureExt. */
export function sanitizeName(name, ext) {
  const clean = String(name || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  return ensureExt(clean, ext);
}

/**
 * Сборка канонического имени из частей (черновик редактора).
 * artists — основные авторы (без фитов), title — название трека.
 */
export function composeFileName(artists, title, ext) {
  const who = (artists || []).join(', ') || 'Без исполнителя';
  const t = String(title || '').trim() || 'Без названия';
  return sanitizeName(who + ' — ' + t, ext);
}

/**
 * Имя файла, которое редактор собрал бы для трека СЕЙЧАС.
 * Используется массовой нормализацией (renameService).
 */
export function fileNameForTrack(track) {
  let artists = [];
  try { artists = parseCredits(track).artists || []; }
  catch (e) {
    console.warn('[TrackName] parseCredits не удался:', track && track.name, e && e.message);
    artists = [];
  }
  return composeFileName(artists, track && track.title, trackExt(track));
}

// TODO: Future Enhancement — настраиваемый шаблон имени ({artist} — {title})
// в настройках; канон останется дефолтом, правило по-прежнему одно здесь.
export default { sanitizeName, composeFileName, fileNameForTrack };