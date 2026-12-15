// js/services/tags/tagWriter.js
/* ============================================================
   ONYX · Запись тегов в файл.
   Движок: FFmpeg (-c:a copy — аудиопоток не перекодируется).
   Fallback: browser-id3-writer для MP3.
   Кэш обложки обновляется ТОЛЬКО если обложка реально встроена:
   при warning === 'coverSkipped' coverKey не меняется — UI не врёт.
   ============================================================ */

import db from '../../utils/db.js';
import store from '../../store.js';
import fileService from '../fileService.js';
import audioService from '../audioService.js';
import { loadScript, downscaleImage } from '../../utils/helpers.js';
import { parseArtistString, splitAlbums, composeArtist, composeAlbums } from '../../utils/credits.js';
import { coverKeyOf, untried } from './coverCache.js';

async function id3Fallback(bytes, tags, coverBlob) {
  const ID3Writer = await loadScript([
    'js/vendor/browser-id3-writer.js',
    'https://cdn.jsdelivr.net/npm/browser-id3-writer@4.4.0/dist/browser-id3-writer.js'
  ], 'ID3Writer');

  const writer = new ID3Writer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  if (tags.title) writer.setFrame('TIT2', tags.title);
  if (tags.artist) writer.setFrame('TPE1', [tags.artist]);
  if (tags.album) writer.setFrame('TALB', tags.album);
  if (tags.year) writer.setFrame('TYER', Number(tags.year) || tags.year);
  if (tags.genre) writer.setFrame('TCON', [tags.genre]);
  if (coverBlob) {
    writer.setFrame('APIC', { type: 3, data: await coverBlob.arrayBuffer(), description: 'Cover' });
  }
  writer.addTag();
  return new Uint8Array(writer.arrayBuffer);
}

/**
 * @param {object} track
 * @param {{title,artist,artists,featured,album,albums,year,genre}} tags
 * @param {Blob|null} coverBlob
 * @param {Function} onProgress
 * @returns {Promise<{bytes: Uint8Array, warning: string|null}>}
 */
export async function writeTags(track, tags, coverBlob, onProgress = () => {}) {
  const bytes = await fileService.readBytes(track);
  if (!bytes || !bytes.byteLength) {
    const e = new Error('needRescan');
    e.code = 'needRescan';
    throw e;
  }

  console.log(`[Tags] запись тегов: ${track.name} (${track.ext}, вход ${bytes.byteLength} Б, обложка: ${coverBlob ? coverBlob.size + ' Б ' + (coverBlob.type || '?') : 'нет'})`);

  const artistStr = tags.artist || composeArtist(tags.artists, tags.featured);
  const albumStr = tags.album || composeAlbums(tags.albums);
  const fileTags = {
    title: tags.title,
    artist: artistStr,
    album: albumStr,
    year: tags.year,
    genre: tags.genre
  };

  let result;
  try {
    result = await audioService.writeTags({ bytes, ext: track.ext, tags: fileTags, coverBlob, onProgress });
    console.log('[Tags] движок: FFmpeg, выход ' + result.bytes.byteLength + ' Б');
  } catch (e) {
    if (track.ext === 'mp3') {
      console.warn('[Tags] FFmpeg недоступен, ID3Writer fallback:', e && e.message);
      result = { bytes: await id3Fallback(bytes, fileTags, coverBlob), warning: 'fallback' };
      console.log('[Tags] движок: ID3Writer, выход ' + result.bytes.byteLength + ' Б');
    } else throw e;
  }

  const parsed = parseArtistString(artistStr);
  const patch = {
    id: track.id,
    title: tags.title || track.title,
    artist: artistStr,
    album: albumStr,
    year: tags.year || '',
    genre: tags.genre || track.genre || '',
    artists: tags.artists || parsed.artists,
    featured: tags.featured || parsed.featured,
    albums: tags.albums || splitAlbums(albumStr)
  };

  if (coverBlob && result.warning !== 'coverSkipped') {
    try {
      const small = await downscaleImage(coverBlob, 300);
      const key = coverKeyOf(track, Date.now());
      await db.covers.put(key, small);
      patch.coverKey = key;
      untried(track.id);
    } catch (e) {
      console.warn('[Tags] превью новой обложки не построено:', e && e.message);
    }
  } else if (coverBlob) {
    console.warn('[Tags] обложка не встроена — кэш и coverKey не меняю');
  }

  store.upsertTracks([patch]);
  await db.tracks.putMany([store.findTrack(track.id)].filter(Boolean));
  console.log('[Tags] записано:', patch.title, '/', patch.artist);
  return result;
}

export default { writeTags };