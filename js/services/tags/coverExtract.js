// js/services/tags/coverExtract.js
/* ============================================================
ONYX · Стратегии извлечения обложки из файла.
Выделено из tags/coverService.js (рефакторинг, партия E): файл
смешивал три независимые стратегии ввода-вывода, оркестрацию
SD-конвейера и политику HI-качества. Здесь ТОЛЬКО извлечение:
· nativeKey  — SAF getMetadata(picture) → кэш → патч Store;
· readerKey  — tagReader.readOneJs (JS-разбор целого файла);
· ownKey     — собственный парсер: голова 1 МБ → целиком;
· readCoverBlob — ОРИГИНАЛ без даунскейла (триммер, HI-ступень).
Правила прежние, ДОСЛОВНО:
· markTried ставится только там, где файл реально РАЗОБРАН
  JS-парсером (нативный батч идёт без картинок — «обложки нет»
  из него не следует);
· ключ строится от mtime трека (putCover), после записи —
  store.patchTracks + persistTrack;
· отказ любой стратегии = null, никогда не бросает наверх.
Зависимости однонаправленные: fileService/store/helpers/bytes/
vendorUrls/tagReader/coverCache. Обратных импортов coverService
нет — циклов не возникает.
============================================================ */
import fileService from '../fileService.js';
import store from '../../store.js';
import { capPlugin, loadScript } from '../../utils/helpers.js';
import { b64ToBlob } from '../../utils/bytes.js';
import { JSMEDIATAGS_URLS } from '../../utils/vendorUrls.js';
import * as readerNS from './tagReader.js';
import { putCover, markTried, persistTrack } from './coverCache.js';

const TAG_HEAD_BYTES = 1024 * 1024;
const reader = () => readerNS.default || readerNS;

function loadTagsLib() { return loadScript(JSMEDIATAGS_URLS, 'jsmediatags'); }

/** Picture-кадр: специализированный readPic, иначе общий парсер. */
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

/** Стратегия 1: нативные метаданные SAF (без чтения файла целиком). */
export async function nativeKey(track) {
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

/** Стратегия 2: полный JS-разбор одного трека (теги + обложка). */
export async function readerKey(track) {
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

/** Стратегия 3: собственный парсер картинки (голова → целиком). */
export async function ownKey(track) {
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

/** Оригинал обложки из файла (без даунскейла). Никогда не бросает. */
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

export default { nativeKey, readerKey, ownKey, readCoverBlob };