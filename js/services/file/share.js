// js/services/file/share.js
/* ============================================================
ONYX · Файловый сервис · СОХРАНЕНИЕ НОВОГО ФАЙЛА И ЭКСПОРТ.
Выделено из services/fileService.js без изменения поведения.
· saveToFolder — создание файла в КОРНЕ выбранного SAF-дерева
  (createFile: findFile → create → перезапись "wt"). Отказ
  noSafTree = у источника нет дерева (FilePicker/inputPick);
  вызывающий (editor/trimmer saveFlow) уходит на Share;
· exportBlob — APK: File writeFile в CACHE + Share.share;
  браузер: <a download> с отложенным revoke objectURL.
НОВОЕ (по сравнению с исходным файлом): saveToFolder стал общей
опорой для текстовых сайдкаров — file/sidecar.js зовёт его для
записи onyx-colors.json / onyx-artists.json в папку музыки.
Состояние только через S; доступ ждём через access.ready().
============================================================ */
import { S } from './state.js';
import { ready } from './access.js';
import { isNative, capPlugin } from '../../utils/helpers.js';
import { bytesToB64, blobToBytes } from '../../utils/bytes.js';

/** Создать/перезаписать файл в корне музыкальной папки (SAF). */
export async function saveToFolder(name, blob) {
  await ready();
  const SS = capPlugin('ScopedStorage');
  if (!S.safTree || !SS || typeof SS.createFile !== 'function') {
    const e = new Error('noSafTree');
    e.code = 'noSafTree';
    throw e;
  }
  const data = bytesToB64(await blobToBytes(blob));
  const res = await SS.createFile({
    treeUri: S.safTree,
    name,
    mimeType: blob.type || 'application/octet-stream',
    data,
  });
  console.log('[FS] новый файл в папке:', res && res.name);
  return res;
}

/** Отдать файл наружу: Share (APK) или скачивание (браузер). */
export async function exportBlob(name, blob) {
  if (isNative()) {
    const FS = capPlugin('Filesystem'), Share = capPlugin('Share');
    if (!FS) { const e = new Error('Filesystem plugin missing'); e.code = 'nativeMissing'; throw e; }
    const b64 = bytesToB64(await blobToBytes(blob));
    const w = await FS.writeFile({ path: name, data: b64, directory: 'CACHE' });
    if (Share) await Share.share({ title: name, url: w.uri, dialogTitle: name });
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export default { saveToFolder, exportBlob };