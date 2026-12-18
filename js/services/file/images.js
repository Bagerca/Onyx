// js/services/file/images.js
/* ============================================================
ONYX · Файловый сервис · РЕЕСТР КАРТИНОК-АВАТАРОВ.
Выделено из services/fileService.js без изменения поведения.
Потребитель — artistAvatarService (индекс имён → файл аватара):
· imageEntries() — синхронный снимок реестров S.webImages (Map)
  и S.safImages (массив); порядок web → SAF и форма записи
  {name, path, file?, mtime, source, uri?} сохранены 1:1;
· refreshImageIndex() — ленивый полный обход ТЕКУЩЕГО источника
  (native-restore не рекурсивен, поэтому аватары добираются здесь).
  Реестр аудио S.webFiles НЕ трогает: walkHandle/walkSaf возвращают
  записи, но сюда они не пишутся. Побочный эффект обхода —
  перезапись scanSkipped/scanIgnored/scanByMime — сохранён как есть;
· imageBlob(entry) — web: готовый File; native: io.readBytes →
  Blob с MIME по расширению (helpers.imageMime).
Состояние только через S (state.js); доступ ждём через access.ready().
============================================================ */
import { S } from './state.js';
import { ready } from './access.js';
import { walkHandle } from './webFs.js';
import { walkSaf } from './safFs.js';
import { readBytes } from './io.js';
import store from '../../store.js';
import { imageMime } from '../../utils/helpers.js';

/** Снимок реестра картинок: web-снимки File, затем записи SAF. */
export function imageEntries() {
  const out = [];
  for (const [path, file] of S.webImages) out.push({ name: file.name, path, file, mtime: file.lastModified || 0, source: 'web' });
  for (const e of S.safImages) out.push(e);
  return out;
}

/** Пересобрать реестр картинок обходом текущего источника. */
export async function refreshImageIndex() {
  await ready();
  const source = store.get().library.source;
  if (!source) return imageEntries().length;
  try {
    if (source.kind === 'web' && S.dirHandle) await walkHandle(S.dirHandle);
    else if (source.kind === 'native' && S.safTree) await walkSaf(S.safTree);
  } catch (e) { console.warn('[FS] refreshImageIndex', e && e.message); }
  return imageEntries().length;
}

/** Blob картинки: web-снимок отдаётся как есть, SAF читается через io. */
export async function imageBlob(entry) {
  if (!entry) return null;
  if (entry.file) return entry.file;
  const bytes = await readBytes(entry);
  if (!bytes || !bytes.length) return null;
  return new Blob([bytes], { type: imageMime(entry.name) });
}

// TODO: Future Enhancement — точечное обновление одной записи реестра
// (файл-аватар изменился на диске) без полного обхода папки.
export default { imageEntries, refreshImageIndex, imageBlob };