// js/services/file/safFs.js
/* ============================================================
ONYX · Файловый сервис · Storage Access Framework (APK).
Выделено из services/fileService.js без изменения поведения.
· nativeUrl — convertFileSrc для воспроизведения/чтения fetch'ем;
· MIME-путь бесплатный: колонка уже пришла курсором, поэтому
  аудио с нечитаемым именем добирается без дополнительных вызовов;
· картинки складываются в S.safImages (реестр аватаров),
  неопознанные — в S.scanIgnored, счётчик добора — S.scanByMime.
ИЗМЕНЕНО (ФИКС «на телефоне выбор папки на 1500 треков выглядит
как зависание: пару минут ничего не происходит»):
1) ПАРАЛЛЕЛЬНЫЙ ОБХОД. Прежде каталоги читались строго
   последовательно: `for (const d of dirs) await walk(...)`.
   Каждый listFiles — это IPC к DocumentsProvider (50–300 мс на
   реальных устройствах, особенно на SD/облачных провайдерах),
   плюс вызов моста и JSON-сериализация. Двести каталогов давали
   минуту тишины. Теперь очередь каталогов разбирается пулом из
   WALK_CONCURRENCY воркеров: провайдер и так отвечает каждому
   вызову в своём потоке (Kotlin-плагин), поэтому запросы честно
   идут параллельно, а не выстраиваются в цепочку.
2) ЖИВОЙ ПРОГРЕСС. hooks.onWalk({found, visited, dirs, path})
   докладывает состояние каждые WALK_REPORT_MS — интерфейс
   показывает счётчик найденного сразу, а не после всего обхода.
3) СТРИМИНГ ТРЕКОВ. hooks.onEntries(batch) отдаёт найденные
   записи пачками (STREAM_BATCH или по завершении каталога).
   Потребитель индексирует их и публикует в Store — библиотека
   наполняется на глазах, а не появляется целиком в конце.
ИНВАРИАНТЫ СОХРАНЕНЫ: потолок CAP, отказ каталога не роняет обход
(запись в S.scanSkipped), классификация по имени ИЛИ MIME,
реестр картинок, отчёт scanIgnored/scanByMime, форма записей.
Порядок записей — по завершению каталогов (детерминирован в
пределах одного обхода); id трека считается от пути, поэтому
порядок на идентичность не влияет.
============================================================ */
import {
  S, CAP, IMAGE_CAP, IGNORED_REPORT_CAP,
  WALK_CONCURRENCY, WALK_REPORT_MS, STREAM_BATCH, resetWalk,
} from './state.js';
import { safeDecode, normFiles, isDir } from './util.js';
import { isAudio, isImage, audioExtFromMime, capPlugin } from '../../utils/helpers.js';

/** content://… → https://localhost/_capacitor_file_… (для <audio>/fetch). */
export function nativeUrl(track) {
  const p = track.uri || track.path;
  return window.Capacitor && window.Capacitor.convertFileSrc ? window.Capacitor.convertFileSrc(p) : p;
}

/**
 * Обход SAF-дерева пулом параллельных запросов.
 * @param {string} treeUri
 * @param {{onWalk?:Function, onEntries?:Function}} hooks
 * @returns {Promise<Array>} записи аудио для scan()
 */
export async function walkSaf(treeUri, hooks = {}) {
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
  resetWalk();
  let byMime = 0;
  const t0 = performance.now();

  const onWalk = typeof hooks.onWalk === 'function' ? hooks.onWalk : null;
  const onEntries = typeof hooks.onEntries === 'function' ? hooks.onEntries : null;
  let pending = [];
  let lastReport = 0;

  const queue = [{ uri: treeUri, path: '' }];
  let active = 0;
  let settled = false;

  const report = (force = false) => {
    S.walk.found = out.length;
    if (!onWalk) return;
    const now = performance.now();
    if (!force && now - lastReport < WALK_REPORT_MS) return;
    lastReport = now;
    try {
      onWalk({ found: out.length, visited: S.walk.visited, dirs: queue.length + active, path: S.walk.path });
    } catch (e) { console.warn('[FS] onWalk', e && e.message); }
  };

  const flush = (force = false) => {
    if (!onEntries || !pending.length) return;
    if (!force && pending.length < STREAM_BATCH) return;
    const batch = pending;
    pending = [];
    try { onEntries(batch); }
    catch (e) { console.warn('[FS] onEntries', e && e.message); }
  };

  /** Один каталог: один вызов моста, классификация без дополнительных IPC. */
  async function visit(job) {
    let res;
    try {
      res = await SS.listFiles({ uri: job.uri });
    } catch (e) {
      console.warn('[FS] SAF listFiles', job.uri, e && e.message);
      skipped.push({ path: job.path || '(каталог)', reason: 'list', detail: String(e && e.message || e) });
      return;
    }
    S.walk.visited++;
    S.walk.path = job.path || '';
    const dirs = [];
    for (const f of normFiles(res)) {
      if (out.length >= CAP) break;
      const name = f.name || safeDecode(String(f.uri).split('/').pop() || '');
      const path = job.path ? job.path + '/' + name : name;
      const mime = f.mime || f.mimeType || '';
      if (isDir(f)) { dirs.push({ uri: f.uri, path }); continue; }

      const mimeExt = audioExtFromMime(mime);
      if (isAudio(name) || mimeExt) {
        const e = { path, name, size: f.size || 0, mtime: f.lastModified || f.mtime || 0, uri: f.uri, native: true };
        if (!isAudio(name) && mimeExt) {
          e.ext = mimeExt;
          byMime++;
          console.log('[FS] SAF аудио опознано по MIME:', path, '→', mime, mimeExt);
        }
        out.push(e);
        pending.push(e);
        continue;
      }
      if ((isImage(name) || /^image\//i.test(mime)) && S.safImages.length < IMAGE_CAP) {
        S.safImages.push({ path, name, size: f.size || 0, mtime: f.lastModified || f.mtime || 0, uri: f.uri, source: 'native' });
        continue;
      }
      if (ignored.length < IGNORED_REPORT_CAP) ignored.push({ path, type: mime });
    }
    if (out.length < CAP) {
      for (const d of dirs) queue.push(d);
      S.walk.dirs += dirs.length;
    }
    flush();
    report();
  }

  /* Пул: WALK_CONCURRENCY каталогов одновременно. */
  await new Promise(resolve => {
    const finished = () => !active && (!queue.length || out.length >= CAP);
    const pump = () => {
      if (settled) return;
      while (active < WALK_CONCURRENCY && queue.length && out.length < CAP) {
        const job = queue.shift();
        active++;
        visit(job)
          .catch(e => console.warn('[FS] SAF visit', job.path, e && e.message))
          .finally(() => {
            active--;
            if (finished()) { settled = true; resolve(); return; }
            pump();
          });
      }
      if (finished()) { settled = true; resolve(); }
    };
    pump();
  });

  flush(true);
  report(true);

  S.scanSkipped = skipped;
  S.scanIgnored = ignored;
  S.scanByMime = byMime;
  if (skipped.length) console.warn('[FS] SAF пропущено при обходе:', skipped.length, skipped);
  console.log(`[FS] SAF-обход: ${out.length} аудио (по MIME ${byMime}), ${S.safImages.length} картинок, ` +
    `${S.walk.visited} каталогов за ${Math.round(performance.now() - t0)} мс (параллельно ${WALK_CONCURRENCY})`);
  return out;
}

export default { nativeUrl, walkSaf };