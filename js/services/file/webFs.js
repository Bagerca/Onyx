// js/services/file/webFs.js
/* ============================================================
ONYX · Файловый сервис · File System Access (браузер/dev).
Выделено из services/fileService.js без изменения поведения.
ПРИМИТИВЫ: parentOf/resolveFileHandle (свежий lookup по пути),
writeBlobToHandle (abort при сбое), refreshWebFile (лечит устаревший
кэш webFiles), readSlice (частичное чтение головы), fileOf.
ОБХОД КАТАЛОГА ДВУХФАЗНЫЙ — главная защита от тихой потери файлов:
во время итерации values() нельзя звать другие async-методы того же
directory-handle, Chromium теряет записи без исключения. Сначала
снимок каталога, потом getFile() и рекурсия.
getFile() при отказе повторяется через СВЕЖИЙ dir.getFileHandle и
только затем файл считается пропущенным (запись в S.scanSkipped).
КЛАССИФИКАЦИЯ ДВУХПУТЕВАЯ: helpers.isAudio по нормализованному
имени, а если имя нечитаемо (невидимки/нет расширения) — добор по
MIME (File.type). Аудио без внятного расширения не теряется.
Состояние берётся и пишется ТОЛЬКО через S (state.js).
============================================================ */
import { S, CAP, IMAGE_CAP, UNKNOWN_PROBE_CAP, IGNORED_REPORT_CAP } from './state.js';
import { isStaleState, pathParts } from './util.js';
import { isAudio, isImage, audioExtFromMime } from '../../utils/helpers.js';

/** Каталог-родитель по относительному пути трека. */
export async function parentOf(path) {
  const parts = pathParts(path);
  let dir = S.dirHandle;
  for (let i = 0; i < parts.length - 1; i++) dir = await dir.getDirectoryHandle(parts[i]);
  return dir;
}

/** Свежий хэндл файла (устаревшее состояние живёт на СТАРОМ хэндле). */
export async function resolveFileHandle(path, { create = false } = {}) {
  const parts = pathParts(path);
  let dir = S.dirHandle;
  for (let i = 0; i < parts.length - 1; i++) dir = await dir.getDirectoryHandle(parts[i]);
  return dir.getFileHandle(parts[parts.length - 1], { create });
}

/** Запись с усечением; при сбое writable.abort, чтобы не оставить мусор. */
export async function writeBlobToHandle(fh, blob) {
  const w = await fh.createWritable({ keepExistingData: false });
  try {
    await w.write(blob);
    await w.close();
  } catch (e) {
    try { if (typeof w.abort === 'function') await w.abort(); } catch (_) { /* noop */ }
    throw e;
  }
}

/** Свежий снимок File с диска (лечит устаревший кэш S.webFiles). */
export async function refreshWebFile(track) {
  if (!S.dirHandle || !track || !track.path) return null;
  try {
    const fh = await resolveFileHandle(track.path);
    const f = await fh.getFile();
    S.webFiles.set(track.path, f);
    return f;
  } catch (e) {
    console.warn('[FS] refreshWebFile:', track.path, e && e.message);
    return null;
  }
}

export async function readSlice(file, head) {
  const slice = head ? file.slice(0, head) : file;
  return new Uint8Array(await slice.arrayBuffer());
}

/**
 * File из записи каталога. Отказ entry.getFile() повторяется через
 * СВЕЖИЙ хэндл каталога, и только затем файл считается пропущенным.
 * skipped=null → тихий режим (картинки и MIME-пробы не критичны).
 */
export async function fileOf(dir, entry, path, skipped) {
  try {
    return await entry.getFile();
  } catch (e) {
    try {
      const fh = await dir.getFileHandle(entry.name);
      return await fh.getFile();
    } catch (e2) {
      const err = e2 || e;
      console.warn('[FS] файл пропущен:', path, err && (err.name || err.message));
      if (skipped) {
        skipped.push({
          path,
          reason: isStaleState(err) ? 'stale' : 'unreadable',
          detail: String((err && err.name ? err.name + ': ' : '') + (err && err.message || err)),
        });
      }
      return null;
    }
  }
}

/** Обход web-папки: снимок каталога → операции → добор по MIME. */
export async function walkHandle(handle) {
  const out = [];
  const skipped = [];
  const unknown = [];
  S.webImages = new Map();

  async function walk(dir, prefix) {
    /* Фаза 1: вычитываем итератор ДО КОНЦА, ничего больше не трогая. */
    const snapshot = [];
    try {
      for await (const entry of dir.values()) snapshot.push(entry);
    } catch (e) {
      console.warn('[FS] обход каталога прерван:', prefix || '(корень)', e && e.message);
      skipped.push({ path: prefix || '(каталог)', reason: 'iterate', detail: String(e && e.message || e) });
    }
    /* Фаза 2: только теперь getFile() и рекурсия. */
    for (const entry of snapshot) {
      if (out.length >= CAP) return;
      const path = prefix ? prefix + '/' + entry.name : entry.name;
      if (entry.kind === 'directory') { await walk(entry, path); continue; }
      if (isAudio(entry.name)) {
        const file = await fileOf(dir, entry, path, skipped);
        if (file) out.push({ path, file });
        continue;
      }
      if (isImage(entry.name) && S.webImages.size < IMAGE_CAP) {
        const file = await fileOf(dir, entry, path, null);
        if (file) S.webImages.set(path, file);
        continue;
      }
      unknown.push({ dir, entry, path });
    }
  }

  await walk(handle, '');

  /* Добор по MIME: имя нечитаемо (невидимки/нет расширения), но
     содержимое — аудио. getFile читает только метаданные. */
  let byMime = 0;
  const ignored = [];
  for (const u of unknown.slice(0, UNKNOWN_PROBE_CAP)) {
    if (out.length >= CAP) break;
    const file = await fileOf(u.dir, u.entry, u.path, null);
    if (!file) continue;
    const ext = audioExtFromMime(file.type);
    if (ext) {
      out.push({ path: u.path, file, ext });
      byMime++;
      console.log('[FS] аудио опознано по MIME:', u.path, '→', file.type, ext);
      continue;
    }
    if (isImage(file.type) && S.webImages.size < IMAGE_CAP) { S.webImages.set(u.path, file); continue; }
    if (ignored.length < IGNORED_REPORT_CAP) ignored.push({ path: u.path, type: file.type || '' });
  }
  if (unknown.length > UNKNOWN_PROBE_CAP) {
    console.warn('[FS] неопознанных записей больше лимита MIME-пробы:', unknown.length);
  }

  S.scanSkipped = skipped;
  S.scanIgnored = ignored;
  S.scanByMime = byMime;
  if (skipped.length) console.warn('[FS] пропущено при обходе:', skipped.length, skipped);
  if (ignored.length) console.log('[FS] не аудио (первые ' + ignored.length + '):', ignored);
  if (byMime) console.log('[FS] добрано по MIME:', byMime);
  return out;
}

export default {
  parentOf, resolveFileHandle, writeBlobToHandle, refreshWebFile,
  readSlice, fileOf, walkHandle,
};