// js/services/file/util.js
/* ============================================================
ONYX · Файловый сервис · чистые помощники (без состояния).
Выделено из services/fileService.js: разбор путей, классификация
записей SAF и единый контракт отказов.
· isStaleState — устаревший снимок File / FS-хэндла (InvalidStateError
  и родня). По нему overwrite/rename/readBytes решают «перечитать с
  диска», а не падать;
· unsupported/noAccess — Error с .code и .reason: потребители
  (editor/saveFlow, trimmer/saveFlow, сайдкары) ветвятся по коду,
  а не по тексту сообщения;
· pathParts/fileNameOf — путь трека всегда относительный, слэши
  прямые; нормализация имени здесь НЕ делается (по пути открываются
  хэндлы, менять его нельзя);
· normFiles/isDir — форма ответа SAF-плагина (files|entries|массив)
  и признак каталога (type|isDirectory|mime).
Модуль ничего не импортирует: чистые функции, ноль зависимостей.
============================================================ */

const STALE_NAMES = new Set(['InvalidStateError', 'NotFoundError', 'NotReadableError']);

/** Устаревшее состояние FS-хэндла/снимка File — лечится свежим lookup. */
export function isStaleState(e) {
  const n = e && e.name;
  const m = String((e && e.message) || '');
  return STALE_NAMES.has(n) || /state cached|changed since|could not be read|no longer|modified/i.test(m);
}

/** Отказ с машинным кодом (потребители ветвятся по .code/.reason). */
export function unsupported(code) {
  const e = new Error(code);
  e.code = code;
  e.reason = code;
  return e;
}

/** Нет доступа к папке: inputPick без dirHandle, отозванные права, SAF без дерева. */
export function noAccess(detail) {
  const e = unsupported('noFolderAccess');
  if (detail) e.detail = detail;
  return e;
}

/** Имя из URI SAF может быть процентно-закодировано. */
export function safeDecode(s) {
  try { return decodeURIComponent(s); }
  catch (_) { return String(s || ''); }
}

export function pathParts(path) { return String(path || '').split('/').filter(Boolean); }

export function fileNameOf(path) {
  const p = pathParts(path);
  return p[p.length - 1] || '';
}

/** Ответ listFiles: {files} | {entries} | массив. */
export function normFiles(res) {
  return (res && (res.files || res.entries)) || (Array.isArray(res) ? res : []);
}

export function isDir(f) {
  return f.type === 'directory' || f.isDirectory === true || f.mime === 'vnd.android.document/directory';
}

export default { isStaleState, unsupported, noAccess, safeDecode, pathParts, fileNameOf, normFiles, isDir };