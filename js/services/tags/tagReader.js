// js/services/tags/tagReader.js
/* ============================================================
ONYX · Чтение тегов. Три источника под одним контрактом:
· getMetadataBatch — один вызов моста на батч (APK, скан);
· getMetadata — одиночный нативный трек;
· jsmediatags — голова файла (1 МБ) → целиком, если не хватило.
Длительность добирается Audio-пробником с таймаутом и очисткой.
УНИФИКАЦИЯ: URL-список jsmediatags → utils/vendorUrls.js
(единый реестр, супerset из 3 адресов вместо локальных 2).
ИЗМЕНЕНО (партия U1b): тело probeDuration переехало в ОБЩИЙ
utils/audioProbe.js (структура была скопирована в trimmer/
saveFlow). Здесь тонкая обёртка: провайдер URL = fileService.
playableUrl, таймаут 9000 мс прежний, revoke:true — blob-URL
принадлежит пробнику (native https не трогаем, guard blob:).
Поведение 1:1: таймер стартует сразу, поздний URL после таймаута
отзывается, лог '[Tags] probeDuration:' сохранён (label='Tags').
============================================================ */
import fileService from '../fileService.js';
import { loadScript, capPlugin } from '../../utils/helpers.js';
import { JSMEDIATAGS_URLS } from '../../utils/vendorUrls.js';
import { parseArtistString, splitAlbums } from '../../utils/credits.js';
import { probeDuration as probeAudio } from '../../utils/audioProbe.js';
import { putCover } from './coverCache.js';

const TAG_HEAD_BYTES = 1024 * 1024;
const PROBE_TIMEOUT_MS = 9000;
let lib = null;

export function ensureLib() {
  if (!lib) lib = loadScript(JSMEDIATAGS_URLS, 'jsmediatags');
  return lib;
}

/** Разбор строки авторства в структуру — для группировки и подсказок. */
export function creditsPatch(patch, track = {}) {
  if (!patch) return patch;
  const artist = String(patch.artist || track.artist || '').trim();
  if (artist) {
    const c = parseArtistString(artist);
    if (c && c.artists && c.artists.length) patch.artists = c.artists;
    if (c && c.featured && c.featured.length) patch.featured = c.featured;
  }
  const album = String(patch.album || track.album || '').trim();
  if (album) {
    const list = splitAlbums(album);
    if (list && list.length) patch.albums = list;
  }
  return patch;
}

/** Только picture-кадр, без даунскейла. */
export async function readPic(blob) {
  const jsmediatags = await ensureLib();
  return new Promise((resolve, reject) => {
    try {
      new jsmediatags.Reader(blob)
        .setTagsToRead(['APIC', 'PIC'])
        .read({
          onSuccess: res => resolve((res && res.tags && res.tags.picture) || null),
          onError: err => reject(new Error((err && (err.info || err.type)) || 'pic read failed'))
        });
    } catch (e) { reject(e); }
  });
}

export async function readTagsFromBlob(track, blob) {
  const jsmediatags = await ensureLib();
  const tags = await new Promise((resolve, reject) => {
    try {
      new jsmediatags.Reader(blob).read({
        onSuccess: res => resolve((res && res.tags) || {}),
        onError: err => reject(new Error((err && (err.info || err.type)) || 'tag read failed'))
      });
    } catch (e) { reject(e); }
  });
  const patch = { id: track.id };
  if (tags.title) patch.title = String(tags.title);
  if (tags.artist) patch.artist = String(tags.artist);
  if (tags.album) patch.album = String(tags.album);
  if (tags.year) patch.year = String(tags.year).slice(0, 4);
  if (tags.genre) patch.genre = String(tags.genre);
  creditsPatch(patch, track);
  if (tags.picture && tags.picture.data && tags.picture.data.length) {
    try {
      const raw = new Blob([new Uint8Array(tags.picture.data)], { type: tags.picture.format || 'image/jpeg' });
      patch.coverKey = await putCover(track, raw);
    } catch (e) {
      console.warn('[Tags] обложка не обработана', track.name, e && e.message);
    }
  }
  return patch;
}

/** JS-fallback для одного трека: голова → целиком. */
export async function readOneJs(track) {
  if (track.source === 'native') {
    const head = await fileService.readBytes(track, { head: TAG_HEAD_BYTES });
    if (!head) return null;
    try {
      return await readTagsFromBlob(track, new Blob([head]));
    } catch (e) {
      console.warn('[Tags] head не хватило, читаю целиком:', track.name, e && (e.type || e.message));
      const full = await fileService.readBytes(track);
      if (!full) return null;
      return await readTagsFromBlob(track, new Blob([full]));
    }
  }
  const file = fileService.getFile(track);
  if (!file) return null;
  return await readTagsFromBlob(track, file);
}

function patchFromNative(track, m) {
  if (!m) return null;
  const patch = { id: track.id };
  if (m.title) patch.title = String(m.title);
  if (m.artist) patch.artist = String(m.artist);
  if (m.album) patch.album = String(m.album);
  if (m.year) patch.year = String(m.year).slice(0, 4);
  if (m.genre) patch.genre = String(m.genre);
  if (m.duration > 0) patch.duration = m.duration;
  creditsPatch(patch, track);
  return patch;
}

/** Один вызов моста на весь батч. null — нативный батч недоступен. */
export async function readNativeBatch(tracks) {
  const SS = capPlugin('ScopedStorage');
  if (!SS || typeof SS.getMetadataBatch !== 'function') return null;
  if (!tracks.length || tracks.some(t => !t.uri)) return null;
  try {
    const res = await SS.getMetadataBatch({ uris: tracks.map(t => t.uri) });
    const items = Array.isArray(res) ? res : (res && (res.items || res.metadatas || res.results));
    if (!Array.isArray(items) || items.length !== tracks.length) return null;
    return tracks.map((tr, i) => patchFromNative(tr, items[i]));
  } catch (e) {
    console.warn('[Tags] getMetadataBatch:', e && e.message);
    return null;
  }
}

export async function readNativeOne(track) {
  const SS = capPlugin('ScopedStorage');
  if (!SS || typeof SS.getMetadata !== 'function' || !track.uri) return null;
  try {
    return patchFromNative(track, await SS.getMetadata({ uri: track.uri }));
  } catch (e) {
    console.warn('[Tags] getMetadata:', track.name, e && e.message);
    return null;
  }
}

/** Длительность через Audio metadata — общий пробник (utils/audioProbe). */
export function probeDuration(track) {
  return probeAudio(() => fileService.playableUrl(track), {
    timeoutMs: PROBE_TIMEOUT_MS,
    revoke: true,
    label: 'Tags',
    name: track && track.name,
  });
}

/** Одиночное чтение с добором длительности. */
export async function readOne(track) {
  if (!track) return null;
  try {
    let patch = null;
    if (track.source === 'native' && track.uri) patch = await readNativeOne(track);
    if (!patch) patch = await readOneJs(track);
    const p = patch || { id: track.id };
    if (!(p.duration > 0) && !(track.duration > 0)) {
      const dur = await probeDuration(track);
      if (dur > 0) p.duration = dur;
    }
    return p;
  } catch (e) {
    console.warn('[Tags] файл пропущен:', track.name, e && (e.type || e.message));
    return null;
  }
}

export default {
  ensureLib, creditsPatch, readPic, readTagsFromBlob, readOneJs,
  readNativeBatch, readNativeOne, probeDuration, readOne
};