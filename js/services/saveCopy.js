// js/services/saveCopy.js
/* ============================================================
ONYX · Единая «сохранить копию»: папка → Share/скачивание.
Выделено (рефакторинг, партия B) из ДВУХ копий: editor/saveFlow
и trimmer/saveFlow держали одинаковый copyOut (saveToFolder →
exportBlob) — нарушение инварианта «единый источник».
Контракт: copyOut(track, name, blob, {label, rescan}) → local.
· label сохраняет тексты логов '[Save]' / '[TrimSave]' дословно;
· rescan повторяет ТОЧНОЕ поведение каждого вызова: editor в
  fallback-ветке перезаписи рескан НЕ делал (false), copy-ветки
  обоих экранов делали (true) — поведение 1:1;
· rescan — fire-and-forget с catch, как в исходниках;
· знает только фасад fileService (циклов нет: фасады файлов
  этот модуль не импортируют).
============================================================ */
import fileService from './fileService.js';

/**
* @param {Object} track
* @param {string} name
* @param {Blob} blob
* @param {{label?:string, rescan?:boolean}} opts
* @returns {Promise<boolean>} local — файл лёг в музыкальную папку
*/
export async function copyOut(track, name, blob, { label = 'Save', rescan = false } = {}) {
  let local = false;
  if (track.source === 'native' && typeof fileService.saveToFolder === 'function') {
    try { await fileService.saveToFolder(name, blob); local = true; console.log(`[${label}] копия в папку:`, name); }
    catch (e) { console.warn(`[${label}] saveToFolder → Share fallback:`, e && e.message); }
  }
  if (!local) { await fileService.exportBlob(name, blob); console.log(`[${label}] экспорт через Share:`, name); }
  if (local && rescan && typeof fileService.rescan === 'function') {
    fileService.rescan().catch(e => console.warn(`[${label}] rescan после копии:`, e && e.message));
  }
  return local;
}

// TODO: Future Enhancement — прогресс/тост выбора папки для web-копий.
export default { copyOut };