// js/services/file/sidecar.js
/* ============================================================
ONYX · Файловый сервис · ТЕКСТОВЫЕ САЙДКАРЫ В КОРНЕ ПАПКЕ.
Выделено из services/fileService.js без изменения поведения.
Один механизм для onyx-colors.json (trackColorService) и
onyx-artists.json (artistMergeService):
· native — чтение одним listFiles по КОРНЮ (без рекурсии) +
readFile; запись через share.saveToFolder (createFile:
findFile → create → перезапись "wt"). Kotlin-плагины НЕ меняются;
· web — getFileHandle / createWritable({keepExistingData:false}):
усечение вместо removeEntry (не теряем данные при частичном сбое);
устаревший хэндл лечится повторной попыткой со свежим lookup
(чтение — 1 повтор, запись — 2 попытки);
· readWebText: NotFoundError → null ПЕРЕД stale-проверкой —
«файла нет» не должно превращаться в ошибку доступа;
· нет доступа (inputPick без dirHandle, отозванные права,
FilePicker без дерева) → Error.code = 'noFolderAccess'
(контракт, по которому ветвятся trackColor/artistMerge).
ИЗМЕНЕНО (ФИКС «вечный сплэш на втором запуске, SD-карта»):
nativeReadText получил ТАЙМАУТ на каждый вызов моста
(NATIVE_READ_TIMEOUT_MS). contentResolver.query/openInputStream
у зависшего DocumentsProvider (SD-карта, облачный провайдер,
процесс провайдера после перезагрузки) блокирует Kotlin-поток
НАВСЕГДА — Promise не сеттлился, и чтение сайдкара держало boot.
Теперь отказ по таймауту = noFolderAccess('timeout: …') →
существующий catch в loadAll → kv-зеркало + само-лечение позже.
Поздний ответ моста игнорируется (обработчики навешаны сразу —
unhandledrejection не возникает). ЗАПИСЬ сайдкаров не тронута.
Реестр картинок, scanSkipped и статистика обхода НЕ трогаются.
Состояние только через S (state.js); доступ ждём через access.ready().
============================================================ */
import { S, TEXT_MIME } from './state.js';
import { ready } from './access.js';
import { isStaleState, noAccess, normFiles, isDir } from './util.js';
import { writeBlobToHandle } from './webFs.js';
import { saveToFolder } from './share.js';
import store from '../../store.js';
import { capPlugin } from '../../utils/helpers.js';
import { b64ToBytes } from '../../utils/bytes.js';

/* Таймаут одного вызова моста при чтении сайдкара. */
const NATIVE_READ_TIMEOUT_MS = 10000;

/** Зависший DocumentsProvider не держит чтение вечно: отказ по таймауту. */
function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      console.warn('[FS] сайдкар: ' + label + ' не ответил за ' + ms + ' мс — отказываю (noFolderAccess)');
      reject(noAccess('timeout: ' + label));
    }, ms);
    promise.then(
      v => { clearTimeout(timer); resolve(v); },
      e => { clearTimeout(timer); reject(e); }
    );
  });
}

async function readWebText(name) {
  try {
    const fh = await S.dirHandle.getFileHandle(name);   // без create: файла может не быть
    const file = await fh.getFile();
    return await file.text();
  } catch (e) {
    if (e && e.name === 'NotFoundError') return null;   // честное «файла нет»
    if (isStaleState(e)) {
      console.warn('[FS] сайдкар: устаревший хэндл, повторный lookup:', name, e && e.message);
      try {
        const fh = await S.dirHandle.getFileHandle(name);
        const file = await fh.getFile();
        return await file.text();
      } catch (e2) {
        if (e2 && e2.name === 'NotFoundError') return null;
        throw noAccess(String(e2 && e2.message || e2));
      }
    }
    throw noAccess(String(e && (e.name || e.message) || e));
  }
}

async function writeWebText(name, text) {
  let perm = await S.dirHandle.queryPermission({ mode: 'readwrite' });
  if (perm !== 'granted') perm = await S.dirHandle.requestPermission({ mode: 'readwrite' });
  if (perm !== 'granted') throw noAccess('readwrite not granted');
  const blob = new Blob([text], { type: TEXT_MIME });
  let lastErr = null;
  /* createWritable({keepExistingData:false}) усекает файл — перезапись
     безопасна и без removeEntry (не теряем данные при частичном сбое). */
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fh = await S.dirHandle.getFileHandle(name, { create: true });
      await writeBlobToHandle(fh, blob);
      return true;
    } catch (e) {
      lastErr = e;
      if (!isStaleState(e)) throw noAccess(String(e && (e.name || e.message) || e));
      console.warn(`[FS] сайдкар: устаревшее состояние (попытка ${attempt + 1}/2):`, e && e.message);
    }
  }
  throw noAccess(String(lastErr && lastErr.message || lastErr));
}

async function nativeReadText(name) {
  const SS = capPlugin('ScopedStorage');
  if (!S.safTree || !SS || typeof SS.listFiles !== 'function' || typeof SS.readFile !== 'function') {
    throw noAccess('saf unavailable');
  }
  /* Один listFiles по КОРНЮ дерева, без рекурсии: сайдкары лежат рядом
     с музыкой, полный обход папки ради одного JSON не нужен.
     Таймаут: провайдер SD-карты может зависнуть навсегда. */
  const res = await withTimeout(SS.listFiles({ uri: S.safTree }), NATIVE_READ_TIMEOUT_MS, 'listFiles');
  const want = String(name).toLowerCase();
  const entry = normFiles(res).find(f => !isDir(f) && String(f.name || '').toLowerCase() === want);
  if (!entry) return null;
  const r = await withTimeout(SS.readFile({ uri: entry.uri }), NATIVE_READ_TIMEOUT_MS, 'readFile');
  if (!r || !r.data) return null;
  return new TextDecoder('utf-8').decode(b64ToBytes(r.data));
}

async function nativeWriteText(name, text) {
  try {
    await saveToFolder(name, new Blob([text], { type: TEXT_MIME }));
    return true;
  } catch (e) {
    throw noAccess(String(e && (e.code || e.message) || e));
  }
}

/**
 * Прочитать текстовый файл из КОРНЯ музыкальной папки.
 * @returns {Promise<string|null>} null — файла нет; бросает noFolderAccess.
 */
export async function readFolderText(name) {
  const clean = String(name || '').trim();
  if (!clean) throw noAccess('empty name');
  await ready();
  const source = store.get().library.source;
  try {
    if (source && source.kind === 'native') return await nativeReadText(clean);
    if (S.dirHandle) return await readWebText(clean);
  } catch (e) {
    if (e && e.code === 'noFolderAccess') throw e;
    console.warn('[FS] readFolderText:', clean, e && (e.name || e.message));
    throw noAccess(String(e && e.message || e));
  }
  throw noAccess('no folder handle');
}

/**
 * Записать текстовый файл в КОРЕНЬ музыкальной папки (создать/перезаписать).
 * @returns {Promise<boolean>} true; бросает noFolderAccess при отказе.
 */
export async function writeFolderText(name, text) {
  const clean = String(name || '').trim();
  if (!clean) throw noAccess('empty name');
  await ready();
  const source = store.get().library.source;
  const body = String(text ?? '');
  try {
    if (source && source.kind === 'native') await nativeWriteText(clean, body);
    else if (S.dirHandle) await writeWebText(clean, body);
    else throw noAccess('no folder handle');
    console.log('[FS] сайдкар записан:', clean, body.length, 'символов');
    return true;
  } catch (e) {
    if (e && e.code === 'noFolderAccess') throw e;
    console.warn('[FS] writeFolderText:', clean, e && (e.name || e.message));
    throw noAccess(String(e && e.message || e));
  }
}

// TODO: Future Enhancement — новые сайдкары (плейлисты, настройки папки)
// поверх того же контракта readFolderText/writeFolderText.
export default { readFolderText, writeFolderText };