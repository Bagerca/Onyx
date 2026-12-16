// js/services/audioService.js
/* ============================================================
ONYX · Фасад аудио-движка.
Публичный контракт: trim(), cancel(), blobFrom(), isReady(),
isBusy(), unload(), writeTags().
УНИФИКАЦИЯ: локальная MIME-карта удалена — blobFrom использует
loader.mimeFor (единственный источник MIME, супerset с aac/opus).
============================================================ */
import '../utils/build.js'; // build-stamp в логе при загрузке движка
import core from './audio/ffmpegCore.js';
import tagMux from './audio/tagMux.js';
import trimmer from './audio/trim.js';
import { mimeFor } from '../utils/loader.js';

export function isReady() { return core.isReady(); }
export function isBusy() { return core.isBusy(); }
export function unload() { core.unload(); }

/** Отмена текущей операции FFmpeg. true — было что отменять. */
export function cancel() {
  const had = core.cancel();
  console.log('[Audio] cancel:', had ? 'операция прервана' : 'активных операций нет');
  return had;
}

export function blobFrom(bytes, ext) { return new Blob([bytes], { type: mimeFor(ext) }); }
export function trim(opts) { return trimmer.trim(opts); }
/** cover: {mode:'keep'|'replace'|'remove', blob?} — см. audio/tagMux.js */
export function writeTags(bytes, ext, tags, cover, opts) { return tagMux.writeTags(bytes, ext, tags, cover, opts); }
export const MAX_BYTES = core.MAX_BYTES;

// TODO: Future Enhancement — эквалайзер/визуализатор через отдельный audio/fx.js.
export default { isReady, isBusy, unload, cancel, blobFrom, trim, writeTags, MAX_BYTES };