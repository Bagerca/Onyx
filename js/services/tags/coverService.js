// js/services/tags/coverService.js
/* ============================================================
ONYX · Обложки для UI — ФАСАД + SD-ОРКЕСТРАЦИЯ.
ИЗМЕНЕНО (рефакторинг, партия E): файл держал три стратегии
извлечения, SD-конвейер и HI-политику в одном месте. Теперь:
tags/coverExtract.js  nativeKey / readerKey / ownKey / readCoverBlob
tags/coverHi.js       HI-ступень (скоуп отказов, дедуп, деградация)
Здесь остались: healKey, ожидание очереди скана, ensureCover
(дедуп по id, порядок стратегий), coverUrl и сброс по событию.
КОНТРАКТ НЕ ИЗМЕНИЛСЯ: ensureCover / ensureCoverHi / readCoverBlob /
coverUrl / forgetHi — tagService и триммер не правятся.
Правила прежние, ДОСЛОВНО:
· очередь скана и ленивая догрузка НЕ читают один файл параллельно
  (fromQueue ждёт публикации патча, затем берёт результат кэша);
· ensureCover дедупит параллельные запросы по track.id;
· устаревший ключ (v4 → v5) или удалённая запись сбрасывают
  отметку untried, чтобы обложка переизвлеклась;
· повреждённый coverKey лечится в null с персистом;
· 'onyx:covers-invalidated' сбрасывает SD-pending И HI-отказы.
ensureCover   → превью COVER_SIZE (списки, мини-плеер)
ensureCoverHi → ОРИГИНАЛ из файла (большой экран плеера)
============================================================ */
import store from '../../store.js';
import { isQueued, handlesCovers, waitTrack } from './tagQueue.js';
import {
  coverUrl as cacheCoverUrl, untried, wasTried, persistTrack,
} from './coverCache.js';
import { nativeKey, readerKey, ownKey, readCoverBlob } from './coverExtract.js';
import { createHiPolicy } from './coverHi.js';

const QUEUE_WAIT_MS = 25000;
const pending = new Map();

/* HI-ступень: превью и оригинал инъектируются, обратных импортов нет. */
const hi = createHiPolicy({
  ensurePreview: track => ensureCover(track),
  healKey,
  readOriginal: readCoverBlob,
});

/* Кэш обложек сброшен (настройки/смена версии ключа) — забываем отказы. */
function onCoversInvalidated() {
  hi.reset();
  pending.clear();
  console.log('[Tags] отказы HI сброшены вместе с кэшем обложек');
}
try { window.addEventListener('onyx:covers-invalidated', onCoversInvalidated); } catch (_) { /* noop */ }

function healKey(track) {
  let key = track.coverKey;
  try {
    const fresh = store.findTrack(track.id);
    if (fresh && fresh.coverKey !== undefined) key = fresh.coverKey;
  } catch (_) { /* store ещё не готов */ }
  if (key != null && typeof key !== 'string') {
    console.warn('[Tags] повреждённый coverKey вылечен:', track.name);
    key = null;
    try { store.patchTracks([{ id: track.id, coverKey: null }]); } catch (_) { /* noop */ }
    persistTrack(track.id).catch(() => {});
  }
  track.coverKey = key || null;
  return track.coverKey;
}

/** Очередь скана уже читает этот файл — берём её результат. */
async function fromQueue(track) {
  if (!isQueued(track.id) || !handlesCovers()) return null;
  const settled = await waitTrack(track.id, QUEUE_WAIT_MS);
  healKey(track);
  if (track.coverKey) {
    const url = await cacheCoverUrl(track);
    if (url) return url;
  }
  if (settled && wasTried(track.id)) return null;
  return null;
}

/** Превью для списков. Никогда не бросает. */
export async function ensureCover(track) {
  if (!track || !track.id) return null;
  try {
    healKey(track);
    if (track.coverKey) {
      const cached = await cacheCoverUrl(track);
      if (cached) return cached;
      untried(track.id);   // ключ устарел (v4 → v5) или запись удалена
    }
    if (wasTried(track.id)) return null;
    const shared = pending.get(track.id);
    if (shared) {
      try { await shared; } catch (_) { /* уже залогировано */ }
      healKey(track);
      return track.coverKey ? cacheCoverUrl(track) : null;
    }
    const job = (async () => {
      const queued = await fromQueue(track);
      if (queued) return queued;
      if (wasTried(track.id)) return null;
      let key = await nativeKey(track);
      if (!key) key = await readerKey(track);
      if (!key) key = await ownKey(track);
      if (!key) return null;
      return cacheCoverUrl({ coverKey: key });
    })();
    pending.set(track.id, job);
    try {
      const url = await job;
      healKey(track);
      if (url) return url;
      return track.coverKey ? cacheCoverUrl(track) : null;
    } finally {
      pending.delete(track.id);
    }
  } catch (e) {
    console.warn('[Tags] ensureCover:', track && track.name, e && e.message);
    return null;
  }
}

/** Оригинал обложки для большого экрана плеера (tags/coverHi.js). */
export function ensureCoverHi(track) { return hi.ensureHi(track); }

/** Оригинал обложки из файла — реэкспорт стратегии (триммер). */
export { readCoverBlob };

export async function coverUrl(track) {
  try { return await cacheCoverUrl(track); }
  catch (e) { console.warn('[Tags] coverUrl:', e && e.message); return null; }
}

/** Явный сброс отказов HI (например, после замены обложки трека). */
export function forgetHi(id) { hi.forget(id); }

console.log('[Tags] фасад coverService собран: coverExtract/coverHi + SD-оркестрация');

// TODO: Future Enhancement — батч-извлечение обложек одним вызовом моста.
export default { ensureCover, ensureCoverHi, readCoverBlob, coverUrl, forgetHi };