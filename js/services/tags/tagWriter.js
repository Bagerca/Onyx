// js/services/tags/tagWriter.js
/* ============================================================
ONYX · Оркестратор записи тегов. Двухфазность:
writeTags()  → готовит байты + план кэша (ничего не коммитит!)
commitCover()→ коммитит кэш ТОЛЬКО после успешной записи файла.

ФИКС КАЧЕСТВА:
· SD-превью делается ТЕМ ЖЕ downscaleImage(COVER_SIZE), что и
  при сканировании — размер и кроп совпадают, «после редактора
  картинка другая» больше не бывает;
· HI кладётся СРАЗУ: plan.blob — это ровно тот JPEG, который
  ушёл в файл, поэтому плеер получает оригинал без перечитывания;
· ключ = mtime записанного файла (cache.newKey), запись force —
  идемпотентность не съедает новую картинку.
Legacy-совместимость: Blob → replace, null → keep,
opts.removeCover → remove.
============================================================ */
import fileService from '../fileService.js';
import audioService from '../audioService.js';
import cache from './coverCache.js';
import { downscaleImage } from '../../utils/helpers.js';
import { audit } from '../../utils/audit.js';

function normalizeCover(cover, opts) {
  if (opts && opts.removeCover) return { mode: 'remove' };
  if (cover && typeof cover === 'object' && cover.mode) return cover;
  if (cover instanceof Blob) return { mode: 'replace', blob: cover };
  return { mode: 'keep' };
}

export async function writeTags(track, tags, cover, opts = {}) {
  const intent = normalizeCover(cover, opts);
  let bytes;
  try {
    bytes = await fileService.readBytes(track);
  } catch (e) {
    console.error('[Tags] чтение файла провалилось:', track.name, e && e.message);
    return { ok: false, reason: 'readFailed', detail: String(e && e.message) };
  }

  const res = await audioService.writeTags(bytes, track.ext, tags, intent, opts);
  bytes = null;
  if (!res.ok) return res;

  const patch = {};
  for (const k of ['title', 'artist', 'album', 'year', 'genre', 'track', 'albumArtist', 'comment']) {
    if (tags[k] !== undefined) patch[k] = String(tags[k]).trim();
  }

  let coverPlan;
  if (intent.mode === 'replace') {
    coverPlan = { action: 'put', blob: res.coverPreview || intent.blob, oldKey: track.coverKey || null };
  } else if (intent.mode === 'remove') {
    coverPlan = { action: 'delete', oldKey: track.coverKey || null };
  } else {
    coverPlan = { action: 'none' };
  }

  return { ok: true, bytes: res.bytes, ext: track.ext, engine: res.engine, warning: res.warning, patch, coverPlan };
}

/**
 * Коммит кэша обложки ПОСЛЕ успешной записи файла.
 * finalTrack — трек с УЖЕ обновлённым mtime (после overwrite/rename).
 * Возвращает патч для store ({coverKey} либо {}).
 */
export async function commitCover(finalTrack, plan, original) {
  try {
    if (!plan || plan.action === 'none') return {};

    if (plan.action === 'delete') {
      if (plan.oldKey) await cache.deleteCover(plan.oldKey);
      cache.untried(finalTrack.id);
      cache.markTried(finalTrack.id);
      return { coverKey: null };
    }

    if (!plan.blob || !plan.blob.size) return {};

    const key = cache.newKey(finalTrack);
    if (!key) return {};

    /* SD — тот же конвейер, что у скана: одинаковый размер и кроп. */
    let preview = plan.blob;
    try { preview = await downscaleImage(plan.blob, cache.COVER_SIZE); }
    catch (e) { console.warn('[Tags] превью новой обложки не сделано, кладу как есть:', e && e.message); }
    await cache.putCover(key, preview, { force: true });

    /* HI — ровно те байты, что встроены в файл. Плеер возьмёт их сразу. */
    try { await cache.putCoverHi(key, plan.blob, { force: true }); }
    catch (e) { console.warn('[Tags] HI новой обложки не сохранён:', e && e.message); }

    if (plan.oldKey && plan.oldKey !== key) await cache.deleteCover(plan.oldKey);
    cache.untried(finalTrack.id);
    audit('cover.commit', { id: finalTrack.id, key });
    console.log('[Tags] обложка закоммичена:', finalTrack.name, key);
    return { coverKey: key };
  } catch (e) {
    console.error('[Tags] commitCover провалился (файл уже записан, кэш перечитает из файла):', e && e.message);
    audit('cover.commitFail', { id: finalTrack.id, msg: String(e && e.message) });
    return {};
  }
}

// TODO: Future Enhancement — batch-редактор тегов для выделенных треков.
export default { writeTags, commitCover };