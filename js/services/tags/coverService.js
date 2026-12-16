// js/services/tags/coverService.js
/* ============================================================
ONYX · Извлечение обложек для UI.
ensureCover   → превью COVER_SIZE (списки, мини-плеер).
ensureCoverHi → ОРИГИНАЛ из файла (большой экран плеера).
ФИКС «плеер навсегда на мыле»:
hiFailed был Set по track.id и НИКОГДА не сбрасывался — ни при
замене обложки, ни при чистке кэша. Один неудачный заход — и трек
до перезапуска показывал 300px превью вместо оригинала.
Теперь:
· hiFailed скоупится по id + coverKey (смена обложки = новый шанс);
· по событию onyx:covers-invalidated сбрасываются hiFailed/hiPending;
· очередь скана не дублируется (реестр ожидания tagQueue).
УНИФИКАЦИЯ: локальный загрузчик jsmediatags удалён →
helpers.loadScript + utils/vendorUrls.js; локальный b64ToBlob
удалён → utils/bytes.js. Поведение извлечения не менялось.
============================================================ */
import fileService from '../fileService.js';
import store from '../../store.js';
import { capPlugin, loadScript } from '../../utils/helpers.js';
import { b64ToBlob } from '../../utils/bytes.js';
import { JSMEDIATAGS_URLS } from '../../utils/vendorUrls.js';
import * as readerNS from './tagReader.js';
import { isQueued, handlesCovers, waitTrack } from './tagQueue.js';
import {
  coverUrl as cacheCoverUrl, hiUrl, putCover, putCoverHi,
  markTried, untried, wasTried, persistTrack,
} from './coverCache.js';

const TAG_HEAD_BYTES = 1024 * 1024;
const QUEUE_WAIT_MS = 25000;
const pending = new Map();
const hiPending = new Map();
const hiFailed = new Set();   // `${id}:${coverKey}` — не просто id
const reader = () => readerNS.default || readerNS;

function hiScope(id, key) { return id + ':' + (key || 'none'); }

/* Кэш обложек сброшен (настройки/смена версии ключа) — забываем отказы. */
function onCoversInvalidated() {
  hiFailed.clear();
  hiPending.clear();
  pending.clear();
  console.log('[Tags] отказы HI сброшены вместе с кэшем обложек');
}
try { window.addEventListener('onyx:covers-invalidated', onCoversInvalidated); } catch (_) { /* noop */ }

/* ---------- парсер картинок ---------- */
function loadTagsLib() { return loadScript(JSMEDIATAGS_URLS, 'jsmediatags'); }

async function pictureOf(blob) {
  const r = reader();
  if (typeof r.readPic === 'function') return r.readPic(blob);
  const jt = await loadTagsLib();
  return new Promise((resolve, reject) => {
    try {
      jt.read(blob, {
        onSuccess: res => resolve((res && res.tags && res.tags.picture) || null),
        onError: e => reject(new Error((e && e.type) || 'tagReadError')),
      });
    } catch (e) { reject(e); }
  });
}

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

async function nativeKey(track) {
  if (track.source !== 'native' || !track.uri) return null;
  const SS = capPlugin('ScopedStorage');
  if (!SS || typeof SS.getMetadata !== 'function') return null;
  let m = null;
  try { m = await SS.getMetadata({ uri: track.uri, picture: true }); }
  catch (e) { console.warn('[Tags] getMetadata(picture):', track.name, e && e.message); return null; }
  if (!m || !m.picture) return null;
  const key = await putCover(track, b64ToBlob(m.picture, m.pictureMime));
  if (!key) return null;
  store.patchTracks([{ id: track.id, coverKey: key }]);
  track.coverKey = key;
  markTried(track.id);
  await persistTrack(track.id);
  console.log('[Tags] обложка нативно:', track.name, key);
  return key;
}

async function readerKey(track) {
  const r = reader();
  if (typeof r.readOneJs !== 'function') return null;
  let patch = null;
  try { patch = await r.readOneJs(track); }
  catch (e) { console.warn('[Tags] readOneJs:', track.name, e && (e.type || e.message)); return null; }
  if (!patch) return null;
  markTried(track.id);
  store.patchTracks([patch]);
  if (typeof patch.coverKey === 'string') {
    track.coverKey = patch.coverKey;
    await persistTrack(track.id);
    return patch.coverKey;
  }
  return null;
}

async function ownKey(track) {
  let pic = null, parsed = false;
  try {
    const head = await fileService.readBytes(track, { head: TAG_HEAD_BYTES });
    if (head && head.length) { pic = await pictureOf(new Blob([head])); parsed = true; }
  } catch (_) { parsed = false; }
  if (!pic) {
    try {
      const full = await fileService.readBytes(track);
      if (full && full.length) { pic = await pictureOf(new Blob([full])); parsed = true; }
    } catch (e) {
      if (!parsed) { console.warn('[Tags] файл не прочитан:', track.name, e && e.message); return null; }
    }
  }
  if (!parsed) return null;
  markTried(track.id);
  if (!pic || !pic.data || !pic.data.length) return null;
  const blob = new Blob([new Uint8Array(pic.data)], { type: pic.format || 'image/jpeg' });
  const key = await putCover(track, blob);
  if (!key) return null;
  store.patchTracks([{ id: track.id, coverKey: key }]);
  track.coverKey = key;
  await persistTrack(track.id);
  console.log('[Tags] обложка JS-парсером:', track.name, key);
  return key;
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

/**
 * Оригинал обложки для большого экрана плеера.
 * Порядок: превью (гарантирует coverKey) → HI-кэш → оригинал из файла.
 */
export async function ensureCoverHi(track) {
  if (!track || !track.id) return null;
  let preview = null;
  try {
    preview = await ensureCover(track);
    healKey(track);
    const key = track.coverKey;
    if (!key) return preview;
    const cached = await hiUrl(key);
    if (cached) return cached;
    const scope = hiScope(track.id, key);
    if (hiFailed.has(scope)) return preview;
    const shared = hiPending.get(scope);
    if (shared) {
      try { await shared; } catch (_) { /* noop */ }
      return (await hiUrl(key)) || preview;
    }
    const job = (async () => {
      const original = await readCoverBlob(track);
      if (!original || !original.size) {
        hiFailed.add(scope);
        console.log('[Tags] оригинал обложки не извлечён, остаюсь на превью:', track.name);
        return null;
      }
      await putCoverHi(key, original);
      return hiUrl(key);
    })();
    hiPending.set(scope, job);
    try {
      const url = await job;
      return url || preview;
    } finally {
      hiPending.delete(scope);
    }
  } catch (e) {
    console.warn('[Tags] ensureCoverHi:', track && track.name, e && e.message);
    return preview;
  }
}

/** Оригинал обложки из файла (без даунскейла). */
export async function readCoverBlob(track) {
  if (!track) return null;
  try {
    if (track.source === 'native' && track.uri) {
      const SS = capPlugin('ScopedStorage');
      if (SS && typeof SS.getMetadata === 'function') {
        try {
          const m = await SS.getMetadata({ uri: track.uri, picture: true });
          if (m && m.picture) return b64ToBlob(m.picture, m.pictureMime);
        } catch (e) { console.warn('[Tags] readCoverBlob native:', e && e.message); }
      }
    }
    let pic = null;
    try {
      const head = await fileService.readBytes(track, { head: TAG_HEAD_BYTES });
      if (head && head.length) pic = await pictureOf(new Blob([head]));
    } catch (_) { /* головы не хватило — читаем целиком */ }
    if (!pic) {
      const full = await fileService.readBytes(track);
      if (full && full.length) pic = await pictureOf(new Blob([full]));
    }
    if (pic && pic.data && pic.data.length) {
      return new Blob([new Uint8Array(pic.data)], { type: pic.format || 'image/jpeg' });
    }
    return null;
  } catch (e) {
    console.warn('[Tags] readCoverBlob:', track.name, e && e.message);
    return null;
  }
}

export async function coverUrl(track) {
  try { return await cacheCoverUrl(track); }
  catch (e) { console.warn('[Tags] coverUrl:', e && e.message); return null; }
}

/** Явный сброс отказов HI (например, после замены обложки трека). */
export function forgetHi(id) {
  if (!id) return;
  for (const scope of [...hiFailed]) if (scope.startsWith(id + ':')) hiFailed.delete(scope);
  for (const scope of [...hiPending.keys()]) if (scope.startsWith(id + ':')) hiPending.delete(scope);
}

// TODO: Future Enhancement — батч-извлечение обложек одним вызовом моста.
export default { ensureCover, ensureCoverHi, readCoverBlob, coverUrl, forgetHi };