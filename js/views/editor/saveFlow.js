// js/views/editor/saveFlow.js
/* ============================================================
ONYX · Пайплайн сохранения: read → write → save → rename → commit.
save(payload, hooks) — хуки принимаются И вторым аргументом,
И внутри payload; отсутствующие не роняют операцию.

ФИКС КЛЮЧА ОБЛОЖКИ: после overwrite трек в Store получает новый
mtime, но локальная переменная final оставалась СТАРЫМ объектом.
commitCover строил ключ от устаревшего mtime → ключ не совпадал
с тем, что потом построит рескан → обложка переизвлекалась.
Теперь final всегда перечитывается из Store перед коммитом.

ФИКС «ПОСЛЕ СОХРАНЕНИЯ ТРЕК НЕ ЗВУЧИТ ДО ПЕРЕЗАГРУЗКИ»:
файл под плеером изменился (overwrite), а иногда сменился и
id/URI (rename), но плеер об этом не узнавал:
· native — Media3 продолжал держать СТАРЫЙ подготовленный
  MediaItem; после rename его URI мёртв, play() лишь ставил
  playWhenReady и асинхронно падал (исключение не бросается,
  поэтому fallback в playPause не срабатывал);
· web — <audio> держал blob-URL прежней версии файла.
Теперь, как и в trimmer/saveFlow: снимаем blob-URL старого и
нового id, перечитываем текущий трек (reloadCurrent сбрасывает
сигнатуру нативной очереди, клампит позицию и сохраняет
play/pause), а если трек лишь в очереди — force updateQueue.
Копия (mode=copy / savedCopyFallback) оригинал не трогает,
поэтому воспроизведение не перезапускается.
Антикоррупция и per-track lock сохранены.
============================================================ */
import store from '../../store.js';
import db from '../../utils/db.js';
import fileService from '../../services/fileService.js';
import audioService from '../../services/audioService.js';
import tagWriter from '../../services/tags/tagWriter.js';
import cache from '../../services/tags/coverCache.js';
import player from '../../components/player.js';
import { downscaleImage } from '../../utils/helpers.js';
import { withLock } from '../../utils/locks.js';
import { audit } from '../../utils/audit.js';
import { confirmDialog } from '../../components/modal.js';

const MIN_VALID_BYTES = 512;
const SUSPICIOUS_BYTES = 1024;

function isBytes(b) {
  return (b instanceof Uint8Array) && b.byteLength >= MIN_VALID_BYTES;
}

async function defaultAsk(reason) {
  const text = reason === 'coverDecode'
    ? 'Не удалось прочитать выбранное изображение. Сохранить теги без новой обложки?'
    : 'Не удалось встроить обложку в этот формат. Сохранить теги без новой обложки?';
  try {
    const ok = await confirmDialog({
      title: 'Обложка не сохранена',
      text,
      confirmLabel: 'Сохранить без обложки',
    });
    return ok ? 'keep' : 'cancel';
  } catch (e) {
    console.warn('[Save] ask dialog', e && e.message);
    return 'cancel';
  }
}

function normalizeOptions(payload, hooks) {
  const p = payload || {};
  const h = hooks || {};
  const fn = (a, b) => (typeof a === 'function' ? a : (typeof b === 'function' ? b : null));
  return {
    track: p.track || null,
    tags: p.tags || {},
    patchExtra: p.patchExtra || {},
    cover: p.cover && p.cover.mode ? p.cover : { mode: 'keep' },
    mode: p.mode === 'copy' ? 'copy' : 'overwrite',
    name: p.name,
    onStage: fn(h.onStage, p.onStage) || (() => {}),
    onProgress: fn(h.onProgress, p.onProgress) || (() => {}),
    ask: fn(h.ask, p.ask) || defaultAsk,
  };
}

function stage(opt, name) {
  try { opt.onStage(name); } catch (e) { console.warn('[Save] onStage', e && e.message); }
}

function progress(opt, p) {
  try { opt.onProgress(p); } catch (e) { console.warn('[Save] onProgress', e && e.message); }
}

function planFromIntent(cover, original) {
  const mode = (cover && cover.mode) || 'keep';
  if (mode === 'replace') return { action: 'put', blob: cover.blob, oldKey: original.coverKey || null };
  if (mode === 'remove') return { action: 'delete', oldKey: original.coverKey || null };
  return { action: 'none' };
}

async function commitCover(finalTrack, plan, original) {
  if (typeof tagWriter.commitCover === 'function') {
    try { return (await tagWriter.commitCover(finalTrack, plan, original)) || {}; }
    catch (e) { console.warn('[Save] commitCover writer’а не сработал, коммичу напрямую:', e && e.message); }
  }
  try {
    if (!plan || plan.action === 'none') return {};
    if (plan.action === 'delete') {
      if (plan.oldKey) await cache.deleteCover(plan.oldKey);
      cache.untried(finalTrack.id);
      cache.markTried(finalTrack.id);
      return { coverKey: null };
    }
    if (!plan.blob) return {};
    const key = cache.newKey(finalTrack);
    if (!key) return {};
    let preview = plan.blob;
    try { preview = await downscaleImage(plan.blob, cache.COVER_SIZE); }
    catch (e) { console.warn('[Save] превью новой обложки не сделано:', e && e.message); }
    await cache.putCover(key, preview, { force: true });
    if (typeof cache.putCoverHi === 'function') {
      try { await cache.putCoverHi(key, plan.blob, { force: true }); } catch (_) { /* оригинал не обязателен */ }
    }
    if (plan.oldKey && plan.oldKey !== key) await cache.deleteCover(plan.oldKey);
    cache.untried(finalTrack.id);
    audit('cover.commit', { id: finalTrack.id, key });
    return { coverKey: key };
  } catch (e) {
    console.error('[Save] коммит кэша обложки провалился (файл уже записан):', e && e.message);
    return {};
  }
}

/**
 * save({ track, tags, patchExtra, cover, mode, name }, { onStage, onProgress, ask })
 * → { ok:true, warning, renamed, finalTrack } | { ok:false, cancelled:true }
 */
export function save(payload, hooks = {}) {
  const opt = normalizeOptions(payload, hooks);
  const { track, tags, patchExtra, cover, mode } = opt;

  if (!track || !track.id) {
    console.error('[Save] не передан трек — сохранение невозможно');
    const e = new Error('trackRequired');
    e.reason = 'trackRequired';
    return Promise.reject(e);
  }

  const fileName = String(opt.name || track.name || ('track.' + (track.ext || 'mp3')));

  return withLock(track.id, async () => {
    audit('save.start', { id: track.id, mode, cover: cover.mode, name: fileName });
    stage(opt, 'write');

    let res = await tagWriter.writeTags(track, tags, cover, { onProgress: p => progress(opt, p) });

    if (res && res.ok === false && (res.reason === 'coverDecode' || res.reason === 'coverEmbed')) {
      const choice = await opt.ask(res.reason);
      if (choice !== 'keep') {
        audit('save.cancel', { id: track.id, reason: res.reason });
        return { ok: false, cancelled: true };
      }
      stage(opt, 'write');
      res = await tagWriter.writeTags(track, tags, { mode: 'keep' }, { onProgress: p => progress(opt, p) });
    }

    if (!res || res.ok === false) {
      const reason = (res && res.reason) || 'writeFailed';
      console.error('[Save] запись тегов отказала:', reason, res && res.detail);
      const e = new Error(reason);
      e.reason = reason;
      e.detail = res && res.detail;
      throw e;
    }
    if (!isBytes(res.bytes)) {
      console.error('[Save] результат не является байтами — запись на диск отменена', res.bytes);
      audit('save.reject', { id: track.id, reason: 'writeEmpty' });
      const e = new Error('writeEmpty');
      e.reason = 'writeEmpty';
      throw e;
    }
    if (mode === 'overwrite' && track.size > 8192 && res.bytes.byteLength < SUSPICIOUS_BYTES) {
      console.error('[Save] подозрительно маленький результат:', res.bytes.byteLength, 'Б вместо', track.size);
      audit('save.reject', { id: track.id, reason: 'writeSuspicious' });
      const e = new Error('writeSuspicious');
      e.reason = 'writeSuspicious';
      throw e;
    }

    stage(opt, 'save');
    let final = track, renamed = false, warning = res.warning || null;
    const blob = audioService.blobFrom(res.bytes, res.ext || track.ext);

    const copyOut = async () => {
      let local = false;
      if (track.source === 'native' && typeof fileService.saveToFolder === 'function') {
        try { await fileService.saveToFolder(fileName, blob); local = true; console.log('[Save] копия в папку:', fileName); }
        catch (e) { console.warn('[Save] saveToFolder → Share fallback:', e && e.message); }
      }
      if (!local) { await fileService.exportBlob(fileName, blob); console.log('[Save] экспорт через Share:', fileName); }
      return local;
    };

    if (mode === 'overwrite') {
      try {
        await fileService.overwrite(track, res.bytes);
      } catch (e) {
        if (e && e.code === 'overwriteUnsupported') { await copyOut(); warning = 'savedCopyFallback'; }
        else throw e;
      }
      /* Store уже знает новый mtime/size — берём свежий объект,
         иначе ключ обложки построится от устаревшего mtime. */
      final = store.findTrack(track.id) || track;

      if (warning !== 'savedCopyFallback' && fileName && fileName !== track.name && typeof fileService.rename === 'function') {
        try { final = await fileService.rename(final, fileName, res.bytes); renamed = true; }
        catch (e) {
          if (e && e.code === 'renameUnsupported') { warning = 'renameUnsupported'; console.warn('[Save] rename недоступен для источника'); }
          else { warning = 'renameFail'; console.error('[Save] rename:', e); }
        }
      }
    } else {
      const local = await copyOut();
      if (local && typeof fileService.rescan === 'function') {
        fileService.rescan().catch(e => console.warn('[Save] rescan после копии:', e && e.message));
      }
    }

    stage(opt, 'commit');
    const plan = res.coverPlan || planFromIntent(cover, track);
    const coverPatch = await commitCover(final, plan, track);
    const patch = { id: final.id, ...(res.patch || {}), ...patchExtra, ...coverPatch };

    if (renamed) {
      const next = { ...final, ...patch };
      store.upsertTracks([next]);
      const stored = store.findTrack(final.id) || next;
      await db.tracks.putMany([stored]);
      if (store.findTrack(track.id)) store.replaceTrack(track.id, stored);
    } else {
      store.upsertTracks([patch]);
      const full = store.findTrack(final.id);
      if (full) await db.tracks.putMany([full]);
    }

    /* --- Плеер: источник под ним изменился (или сменился id/URI) ---
       Без этого Media3 играет старый подготовленный MediaItem, а
       <audio> держит мёртвый blob: play не даёт звука до перезагрузки.
       Копия оригинал не трогает — воспроизведение не перезапускаем. */
    const originalTouched = mode === 'overwrite' && warning !== 'savedCopyFallback';
    if (originalTouched) {
      try {
        const p = store.get().player;
        const touched = final.id !== track.id ? [track.id, final.id] : [track.id];
        const isCurrent = touched.includes(p.currentId);
        const inQueue = (p.queue || []).some(id => touched.includes(id));
        player.invalidateTrackUrl(track.id);
        if (final.id !== track.id) player.invalidateTrackUrl(final.id);
        if (isCurrent) {
          console.log('[Save] перечитываю источник играющего трека:', final.name);
          player.reloadCurrent().catch(e => console.warn('[Save] reloadCurrent:', e && e.message));
        } else if (inQueue && typeof player.syncQueue === 'function') {
          console.log('[Save] трек в очереди — обновляю нативную очередь:', final.name);
          player.syncQueue();
        }
      } catch (e) {
        console.warn('[Save] синхронизация плеера:', e && e.message);
      }
    }

    audit('save.ok', { id: final.id, renamed, warning });
    console.log('[Save] готово:', final.name, warning || 'без предупреждений');
    return { ok: true, warning, renamed, finalTrack: store.findTrack(final.id) || final };
  });
}

// TODO: Future Enhancement — атомарный overwrite (temp → rename) в fileService.
export default { save };