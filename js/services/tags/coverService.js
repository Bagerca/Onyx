// js/services/tags/coverService.js
/* ============================================================
   ONYX · Извлечение обложек.
   ensureCover — превью 300px для UI: нативный retriever → JS-fallback.
   Однозначный результат кэшируется, транзиентная ошибка — нет
   (повтор при следующем показе строки).
   readCoverBlob — ОРИГИНАЛ из файла, для перезаписи без потери
   качества; 300px-превью из кэша UI в файл никогда не попадает.
   ============================================================ */

import fileService from '../fileService.js';
import store from '../../store.js';
import { capPlugin } from '../../utils/helpers.js';
import { coverUrl, putCover, markTried, untried, wasTried, persistTrack } from './coverCache.js';
import { readOneJs, readPic } from './tagReader.js';

const TAG_HEAD_BYTES = 1024 * 1024;
const pending = new Map();   // id -> Promise (дедупликация параллельных запросов)

function b64ToBlob(b64, mime) {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Blob([u8], { type: mime || 'image/jpeg' });
}

export async function ensureCover(track) {
  if (!track) return null;

  if (track.coverKey) {
    const cached = await coverUrl(track);
    if (cached) return cached;
    // Ключ есть, но blob пропал из кэша (LRU) — разрешаем повторное извлечение.
    untried(track.id);
  }
  if (wasTried(track.id)) return null;
  if (pending.has(track.id)) return pending.get(track.id);

  const job = (async () => {
    // 1) Быстрый нативный путь (APK): MediaMetadataRetriever.embeddedPicture.
    if (track.source === 'native' && track.uri) {
      const SS = capPlugin('ScopedStorage');
      if (SS && typeof SS.getMetadata === 'function') {
        try {
          const m = await SS.getMetadata({ uri: track.uri, picture: true });
          if (m && m.picture) {
            const key = await putCover(track, b64ToBlob(m.picture, m.pictureMime));
            store.patchTracks([{ id: track.id, coverKey: key }]);
            track.coverKey = key;
            markTried(track.id);
            await persistTrack(track.id);
            return coverUrl(track);
          }
          console.log('[Tags] retriever без обложки — JS-fallback:', track.name);
        } catch (e) {
          console.warn('[Tags] getMetadata(picture):', track.name, e && e.message);
          // не блокируем повтор: падаем в JS-fallback ниже
        }
      }
    }

    // 2) JS-fallback через ридер тегов (голова файла → целиком).
    try {
      const patch = await readOneJs(track);
      markTried(track.id);
      if (patch && patch.coverKey) {
        store.patchTracks([patch]);
        track.coverKey = patch.coverKey;
        await persistTrack(track.id);
        return coverUrl(track);
      }
      return null;
    } catch (e) {
      console.warn('[Tags] ensureCover JS:', track.name, e && (e.type || e.message));
      return null;
    }
  })();

  pending.set(track.id, job);
  try {
    return await job;
  } finally {
    pending.delete(track.id);
  }
}

/** Оригинал обложки (без даунскейла) — для записи в файл. */
export async function readCoverBlob(track) {
  if (!track) return null;

  if (track.source === 'native' && track.uri) {
    const SS = capPlugin('ScopedStorage');
    if (SS && typeof SS.getMetadata === 'function') {
      try {
        const m = await SS.getMetadata({ uri: track.uri, picture: true });
        if (m && m.picture) return b64ToBlob(m.picture, m.pictureMime);
      } catch (e) {
        console.warn('[Tags] readCoverBlob native:', track.name, e && e.message);
      }
    }
  }

  let pic = null;
  try {
    const head = await fileService.readBytes(track, { head: TAG_HEAD_BYTES });
    if (head && head.length) pic = await readPic(new Blob([head]));
  } catch (e) {
    console.warn('[Tags] обложка: голова не прочитана, читаю целиком:', track.name, e && (e.type || e.message));
    try {
      const full = await fileService.readBytes(track);
      if (full && full.length) pic = await readPic(new Blob([full]));
    } catch (e2) {
      console.warn('[Tags] обложка не прочитана:', track.name, e2 && e2.message);
    }
  }

  if (pic && pic.data && pic.data.length) {
    return new Blob([new Uint8Array(pic.data)], { type: pic.format || 'image/jpeg' });
  }
  return null;
}

export default { ensureCover, readCoverBlob, coverUrl };