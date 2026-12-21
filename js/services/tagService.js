// js/services/tagService.js
/* ============================================================
ONYX · Фасад тегов, обложек и фона.
Каждый экспорт — функция-обёртка, резолвящая цель в момент
вызова: порядок инициализации и циклические импорты безопасны,
форма экспорта подмодулей (default/named) не важна.
ensureCover   → превью COVER_SIZE (единый размер из tags/coverCache.js;
раньше в комментарии стояло устаревшее «300px»)
ensureCoverHi → оригинал из файла (большой экран плеера)
ИЗМЕНЕНО (партия U3): УДАЛЁН мёртвый экспорт creditsPatch.
Он был не только без потребителей, но и СЛОМАН: обёртка звала
R().creditsPatch([track]), а реальная сигнатура подмодуля —
creditsPatch(patch, track) (патч первым аргументом). Вызов вернул
бы undefined вместо патча. Настоящий разбор авторства живёт в
tags/tagReader.creditsPatch и вызывается оттуда же (readTagsFromBlob,
patchFromNative) — он НЕ тронут. Публичная поверхность фасада
сузилась на один заведомо нерабочий метод; остальные обёртки 1:1.
============================================================ */
import db from '../utils/db.js';
import { playerBackdrop } from '../utils/backdrop.js';
import * as readerNS from './tags/tagReader.js';
import * as coversNS from './tags/coverService.js';
import * as cacheNS from './tags/coverCache.js';
import * as writerNS from './tags/tagWriter.js';
import * as queueNS from './tags/tagQueue.js';

const R = () => readerNS.default || readerNS;
const C = () => coversNS.default || coversNS;
const K = () => cacheNS.default || cacheNS;
const W = () => writerNS.default || writerNS;
const Q = () => queueNS.default || queueNS;

function call(mod, name, args, fallback) {
  const fn = mod && mod[name];
  if (typeof fn === 'function') return fn.apply(mod, args);
  if (typeof fallback === 'function') return fallback();
  console.warn('[Tags] метод недоступен:', name);
  return Promise.resolve(null);
}

/* ---------- обложки ---------- */
export function ensureCover(track) {
  return call(C(), 'ensureCover', [track], () => call(K(), 'coverUrl', [track]));
}
/** Оригинал для плеера; при недоступности — превью, а не пустота. */
export function ensureCoverHi(track) {
  return call(C(), 'ensureCoverHi', [track], () => ensureCover(track));
}
export function coverUrl(track) {
  return call(K(), 'coverUrl', [track]);
}
export function readCoverBlob(track) {
  return call(C(), 'readCoverBlob', [track]);
}
export function invalidateCovers() {
  const k = K();
  if (typeof k.invalidateCovers === 'function') return k.invalidateCovers();
  return null;
}
export function backdropUrl(track) {
  return playerBackdrop(track, { ensureCover, covers: db.covers });
}

/* ---------- чтение ---------- */
export function ensureLib() {
  return call(R(), 'ensureLib', [], () => Promise.resolve(null));
}
export function readOne(track) {
  return call(R(), 'readOne', [track]);
}
export function readPic(blob) {
  return call(R(), 'readPic', [blob]);
}

/* ---------- запись ---------- */
export function writeTags(...args) {
  return call(W(), 'writeTags', args);
}
export function commitCover(...args) {
  return call(W(), 'commitCover', args, () => Promise.resolve({}));
}

/* ---------- очередь сканирования ---------- */
export function startQueue(...args) {
  return call(Q(), 'startQueue', args);
}
export function stopQueue() {
  const q = Q();
  if (typeof q.stopQueue === 'function') return q.stopQueue();
  if (typeof q.cancelQueue === 'function') return q.cancelQueue();
  return null;
}
export function cancelQueue() { return stopQueue(); }

/* ---------- ключи ---------- */
export function coverKeyOf(track, mtime) {
  const k = K();
  return typeof k.coverKeyOf === 'function' ? k.coverKeyOf(track, mtime) : null;
}

// TODO: Future Enhancement — облачная синхронизация тегов поверх фасада.
export default {
  ensureLib, coverUrl, ensureCover, ensureCoverHi, readCoverBlob, backdropUrl, invalidateCovers,
  startQueue, stopQueue, cancelQueue, writeTags, commitCover,
  readOne, readPic, coverKeyOf,
};