// js/services/tagService.js
/* ============================================================
   ONYX · Теги — фасад. Публичный контракт прежний, реализация
   разложена по ответственности:
     tags/coverCache.js  — ключи v3, objectURL, IndexedDB, персист
     tags/tagReader.js   — jsmediatags + нативный батч + длительность
     tags/coverService.js— ensureCover (превью) / readCoverBlob (оригинал)
     tags/tagWriter.js   — FFmpeg -c:a copy, ID3Writer fallback
     tags/tagQueue.js    — очередь скана, тихие патчи, отмена
     utils/backdrop.js   — запечённое «стекло» фона плеера (bd2:)
   Импорты снаружи не меняются: import tagService from '.../tagService.js'.
   ============================================================ */

import db from '../utils/db.js';
import { playerBackdrop } from '../utils/backdrop.js';
import coverCache from './tags/coverCache.js';
import reader from './tags/tagReader.js';
import covers from './tags/coverService.js';
import writer from './tags/tagWriter.js';
import queue from './tags/tagQueue.js';

export const ensureLib = reader.ensureLib;
export const coverUrl = coverCache.coverUrl;
export const ensureCover = covers.ensureCover;
export const readCoverBlob = covers.readCoverBlob;
export const writeTags = writer.writeTags;
export const startQueue = queue.startQueue;
export const stopQueue = queue.stopQueue;
export const invalidateCovers = coverCache.invalidateCovers;

export const readOne = reader.readOne;
export const readPic = reader.readPic;
export const creditsPatch = reader.creditsPatch;
export const cancelQueue = queue.stopQueue;

/**
 * Фон плеера: запечённое «стекло» (blur внутри картинки, не per-frame).
 * Кэш — IndexedDB, ключ bd2:; старые пиксельные bd: записи вытеснит LRU.
 * // TODO: Future Enhancement — перевести collectionService.backdropUrl
 * на этот же пайплайн, чтобы фон коллекций тоже был «стеклом».
 */
export async function backdropUrl(track) {
  return playerBackdrop(track, { ensureCover: covers.ensureCover, covers: db.covers });
}

export default {
  ensureLib,
  coverUrl,
  ensureCover,
  readCoverBlob,
  backdropUrl,
  invalidateCovers,
  startQueue,
  stopQueue,
  cancelQueue,
  writeTags,
  readOne,
  readPic,
  creditsPatch
};