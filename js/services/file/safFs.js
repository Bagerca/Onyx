// js/services/file/safFs.js
/* ============================================================
ONYX · Файловый сервис · Storage Access Framework (APK).
Выделено из services/fileService.js без изменения поведения.
· walkSaf — рекурсивный обход дерева одним listFiles на каталог
  (плагин отдаёт все колонки одним курсором). Отказ каталога не
  роняет обход: запись уходит в S.scanSkipped, остальные каталоги
  читаются дальше;
· MIME-путь здесь бесплатный: колонка уже пришла курсором, поэтому
  аудио с нечитаемым именем добирается без дополнительных вызовов;
· картинки складываются в S.safImages (реестр аватаров исполнителей),
  неопознанные — в S.scanIgnored, счётчик добора — S.scanByMime;
· nativeUrl — convertFileSrc для воспроизведения/чтения fetch'ем.
Классификация записей (normFiles/isDir) и разбор имён (safeDecode)
живут в util.js — здесь только обход и адресация.
============================================================ */
import { S, CAP, IMAGE_CAP, IGNORED_REPORT_CAP } from './state.js';
import { safeDecode, normFiles, isDir } from './util.js';
import { isAudio, isImage, audioExtFromMime, capPlugin } from '../../utils/helpers.js';

/** content://… → https://localhost/_capacitor_file_… (для <audio>/fetch). */
export function nativeUrl(track) {
  const p = track.uri || track.path;
  return window.Capacitor && window.Capacitor.convertFileSrc ? window.Capacitor.convertFileSrc(p) : p;
}

/** Обход SAF-дерева. Бросает nativeMissing, если плагин недоступен. */
export async function walkSaf(treeUri) {
  const SS = capPlugin('ScopedStorage');
  if (!SS || typeof SS.listFiles !== 'function') {
    const e = new Error('safMissing');
    e.code = 'nativeMissing';
    throw e;
  }
  const out = [];
  const skipped = [];
  const ignored = [];
  S.safImages = [];
  let byMime = 0;
  const t0 = performance.now();

  async function walk(uri, prefix) {
    let res;
    try { res = await SS.listFiles({ uri }); }
    catch (e) {
      console.warn('[FS] SAF listFiles', uri, e && e.message);
      skipped.push({ path: prefix || '(каталог)', reason: 'list', detail: String(e && e.message || e) });
      return;
    }
    const dirs = [];
    for (const f of normFiles(res)) {
      if (out.length >= CAP) return;
      const name = f.name || safeDecode(String(f.uri).split('/').pop() || '');
      const path = prefix ? prefix + '/' + name : name;
      const mime = f.mime || f.mimeType || '';
      if (isDir(f)) { dirs.push({ uri: f.uri, path }); continue; }
      /* MIME-путь бесплатный: колонка уже пришла курсором. */
      const mimeExt = audioExtFromMime(mime);
      if (isAudio(name) || mimeExt) {
        const e = { path, name, size: f.size || 0, mtime: f.lastModified || f.mtime || 0, uri: f.uri, native: true };
        if (!isAudio(name) && mimeExt) {
          e.ext = mimeExt;
          byMime++;
          console.log('[FS] SAF аудио опознано по MIME:', path, '→', mime, mimeExt);
        }
        out.push(e);
        continue;
      }
      if ((isImage(name) || /^image\//i.test(mime)) && S.safImages.length < IMAGE_CAP) {
        S.safImages.push({ path, name, size: f.size || 0, mtime: f.lastModified || f.mtime || 0, uri: f.uri, source: 'native' });
        continue;
      }
      if (ignored.length < IGNORED_REPORT_CAP) ignored.push({ path, type: mime });
    }
    for (const d of dirs) { if (out.length >= CAP) break; await walk(d.uri, d.path); }
  }

  await walk(treeUri, '');
  S.scanSkipped = skipped;
  S.scanIgnored = ignored;
  S.scanByMime = byMime;
  if (skipped.length) console.warn('[FS] SAF пропущено при обходе:', skipped.length, skipped);
  console.log(`[FS] SAF-обход: ${out.length} аудио (по MIME ${byMime}), ${S.safImages.length} картинок за ${Math.round(performance.now() - t0)} мс`);
  return out;
}

export default { nativeUrl, walkSaf };