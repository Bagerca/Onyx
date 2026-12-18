// js/services/fileService.js
/* ============================================================
ONYX · Файловый сервис — ТОНКИЙ ФАСАД (разделение завершено).
Бывший монолит (~950 строк, 10 обязанностей) разбит по файлам;
здесь только реэкспорты публичного контракта 1:1 + диагностика.
Потребители импортируют этот путь как раньше — правки не нужны.

Карта подмодулей (js/services/file/):
  state.js    единственный владелец состояния S + лимиты обхода
  util.js     чистые помощники (isStaleState/noAccess/пути/SAF-форма)
  access.js   init / restoreWeb / ready / гонка restore (restoreGen)
  webFs.js    FS Access: примитивы + двухфазный walkHandle + MIME-добор
  safFs.js    SAF: walkSaf + nativeUrl
  pick.js     четыре пикера (SAF-дерево / FilePicker / FS Access / input)
  scan.js     scan / rescan / pickAndScan / scanReport (коллизии id, tagsOk)
  io.js       getFile / playableUrl / readBytes / overwrite / rename
  share.js    saveToFolder (SAF createFile) / exportBlob (Share/download)
  sidecar.js  readFolderText / writeFolderText (onyx-colors/artists.json)
  images.js   imageEntries / refreshImageIndex / imageBlob (аватары)

ИНВАРИАНТЫ:
· состояние живёт ТОЛЬКО в S (state.js) — локальных копий нет;
· default-объект повторяет состав ключей монолита; nativeUrl,
  как и раньше, экспортируется ТОЛЬКО именованно;
· window.__ONYX_SCAN__.report() — диагностика «почему файла нет
  в библиотеке» (на неё ссылается тост toast.scanSkipped);
· markRestored / nativePickFiles / walk* — внутренние контракты
  подмодулей, наружу через фасад не экспортируются.
============================================================ */
import { init, restoreWeb, ready, isNeedsRescan } from './file/access.js';
import { pickFolder } from './file/pick.js';
import { scan, scanReport, pickAndScan, rescan } from './file/scan.js';
import { getFile, playableUrl, readBytes, overwrite, rename } from './file/io.js';
import { nativeUrl } from './file/safFs.js';
import { saveToFolder, exportBlob } from './file/share.js';
import { readFolderText, writeFolderText } from './file/sidecar.js';
import { imageEntries, refreshImageIndex, imageBlob } from './file/images.js';

/* Именованные экспорты — полный публичный контракт прежнего файла. */
export {
  init, restoreWeb, ready, isNeedsRescan,
  pickFolder,
  scan, scanReport, pickAndScan, rescan,
  getFile, playableUrl, readBytes, overwrite, rename,
  nativeUrl,
  saveToFolder, exportBlob,
  readFolderText, writeFolderText,
  imageEntries, refreshImageIndex, imageBlob,
};

/* Диагностика «почему файла нет в библиотеке» — из консоли. */
try { window.__ONYX_SCAN__ = { report: scanReport }; } catch (_) { /* noop */ }

console.log('[FS] фасад fileService собран: state/access/webFs/safFs/pick/scan/io/share/sidecar/images');

// TODO: Future Enhancement — облачный/стриминговый источник подключается
// новым подмодулем file/ + реэкспортом здесь; потребители не меняются.
export default {
  init, restoreWeb, ready, pickFolder, pickAndScan, rescan, scan, scanReport,
  getFile, playableUrl, readBytes, overwrite, rename, saveToFolder, exportBlob, isNeedsRescan,
  imageEntries, refreshImageIndex, imageBlob, readFolderText, writeFolderText
};