// js/services/audio/tagMux.js
/* ============================================================
ONYX · Запись тегов с ЯВНЫМ намерением обложки:
keep    → -map 0 -c copy (обложка копируется из файла как есть)
replace → нормализация в JPEG + матрица контейнеров
remove  → -map 0:a (осознанное удаление)
ФИКС ПОРЧИ ФАЙЛОВ: core.run() возвращает {ok,bytes|reason},
а не байты и не исключение. Раньше объект отказа уходил наверх
как bytes → new Blob([object]) → в оригинал писался текст
"[object Object]". Теперь ok проверяется ВСЕГДА, результат
валидируется по типу, отказ поднимается с реальным reason.
УНИФИКАЦИЯ: локальный loadScript удалён → helpers.loadScript;
URL-списки → utils/vendorUrls.js; мёртвая MIME-карта удалена
(наружу не использовалась; MIME живёт в loader.mimeFor).
============================================================ */
import core from './ffmpegCore.js';
import { toJpeg, flacPictureB64 } from './coverJpeg.js';
import { audit } from '../../utils/audit.js';
import { loadScript } from '../../utils/helpers.js';
import { JSMEDIATAGS_URLS, ID3WRITER_URLS } from '../../utils/vendorUrls.js';

const META = { title: 'title', artist: 'artist', album: 'album', year: 'date', genre: 'genre', track: 'track', albumArtist: 'album_artist', comment: 'comment' };
/* Отказы, при которых имеет смысл предложить «сохранить без обложки». */
const COVER_SUSPECT = new Set(['ffmpegExit', 'ffmpegCrash', 'ffmpegExecTimeout']);

const loadTags = () => loadScript(JSMEDIATAGS_URLS, 'jsmediatags');
const loadWriter = () => loadScript(ID3WRITER_URLS, 'ID3Writer');

/* ---------- дешёвые проверки наличия обложки в байтах ---------- */
function ascii(b, p, n) { let s = ''; for (let i = p; i < p + n && i < b.length; i++) s += String.fromCharCode(b[i]); return s; }
function syncsafe(b, p) { return (b[p] << 21) | (b[p + 1] << 14) | (b[p + 2] << 7) | b[p + 3]; }

function id3HasApic(b) {
  if (b.length < 10 || ascii(b, 0, 3) !== 'ID3') return false;
  const ver = b[3], size = syncsafe(b, 6), end = Math.min(10 + size, b.length);
  let p = 10;
  while (p + 10 <= end) {
    const id = ascii(b, p, 4);
    if (id.charCodeAt(0) === 0) break; // padding
    const fs = ver >= 4 ? syncsafe(b, p + 4) : ((b[p + 4] << 24) | (b[p + 5] << 16) | (b[p + 6] << 8) | b[p + 7]);
    if (id === 'APIC' || id === 'PIC') return true;
    if (fs <= 0) break;
    p += 10 + fs;
  }
  return false;
}

function flacHasPicture(b) {
  if (b.length < 8 || ascii(b, 0, 4) !== 'fLaC') return false;
  let p = 4;
  for (let i = 0; i < 64 && p + 4 <= b.length && p < 8 * 1024 * 1024; i++) {
    const hdr = b[p], type = hdr & 0x7f, last = hdr & 0x80;
    const len = (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3];
    if (type === 6) return true;
    p += 4 + len;
    if (last) break;
  }
  return false;
}

function findAscii(b, needle, from, to) {
  const n = needle.length, end = Math.min(to, b.length);
  outer: for (let i = Math.max(0, from); i <= end - n; i++) {
    if (b[i] !== needle.charCodeAt(0)) continue;
    for (let j = 1; j < n; j++) if (b[i + j] !== needle.charCodeAt(j)) continue outer;
    return true;
  }
  return false;
}

export function hasCover(bytes, ext) {
  if (!(bytes instanceof Uint8Array) || !bytes.length) return false;
  try {
    switch (ext) {
      case 'mp3': return id3HasApic(bytes);
      case 'flac': return flacHasPicture(bytes);
      case 'm4a': return findAscii(bytes, 'covr', 0, 4 * 1024 * 1024) || findAscii(bytes, 'covr', bytes.length - 4 * 1024 * 1024, bytes.length);
      case 'ogg': return findAscii(bytes, 'METADATA_BLOCK_PICTURE', 0, 512 * 1024);
      default: return false;
    }
  } catch (e) { console.warn('[TagMux] verify-парс не удался', e && e.message); return false; }
}

/* ---------- извлечение APIC через jsmediatags (для MP3 keep) ---------- */
async function extractPic(bytes) {
  const jt = await loadTags();
  const read = blob => new Promise((resolve, reject) => {
    try { jt.read(blob, { onSuccess: r => resolve(r), onError: e => reject(new Error((e && e.type) || 'tagReadError')) }); }
    catch (e) { reject(e); }
  });
  const HEAD = 1024 * 1024;
  let res = null;
  try { res = await read(new Blob([bytes.subarray(0, Math.min(HEAD, bytes.length))])); }
  catch (e) { console.log('[TagMux] head-чтение не удалось, читаю целиком:', e.message); }
  if (!res || !res.tags || !res.tags.picture) {
    res = await read(new Blob([bytes])); // полный парс — definitive
  }
  const pic = res && res.tags && res.tags.picture;
  if (pic && pic.data && pic.data.length) {
    return { data: new Uint8Array(pic.data), format: pic.format || 'image/jpeg' };
  }
  return null;
}

function metaArgs(tags) {
  const a = [];
  for (const [k, ff] of Object.entries(META)) {
    const v = (tags[k] == null ? '' : String(tags[k])).trim();
    if (v) a.push('-metadata', `${ff}=${v}`);
  }
  return a;
}

function exactBuffer(bytes) {
  return (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) ? bytes.buffer : bytes.slice().buffer;
}

/* ---------- MP3 fast path: browser-id3-writer ---------- */
async function writeMp3Id3(bytes, tags, cover) {
  const W = await loadWriter();
  let apic = null;
  if (cover.mode === 'keep') {
    apic = await extractPic(bytes); // null = в файле обложки реально нет
    if (apic) console.log('[TagMux] keep: оригинальный APIC сохранён (' + apic.data.length + ' Б)');
  } else if (cover.mode === 'replace') {
    const j = await toJpeg(cover.blob);
    apic = { data: j.bytes, format: 'image/jpeg' };
  }
  const writer = new W(exactBuffer(bytes));
  const set = (frame, val) => { const v = (val == null ? '' : String(val)).trim(); if (v) writer.setFrame(frame, v); };
  set('TIT2', tags.title); set('TPE1', tags.artist); set('TALB', tags.album);
  set('TYER', tags.year); set('TCON', tags.genre); set('TRCK', tags.track);
  set('TPE2', tags.albumArtist);
  /* COMM в browser-id3-writer — объект {description, text}, не строка. */
  const comment = (tags.comment == null ? '' : String(tags.comment)).trim();
  if (comment) writer.setFrame('COMM', { description: 'Comment', text: comment });
  if (apic) {
    writer.setFrame('APIC', { type: 3, data: exactBuffer(apic.data), description: 'Cover' });
  }
  writer.addTag();
  const out = new Uint8Array(writer.arrayBuffer);
  if (!out.length) throw new Error('id3EmptyResult');
  return { bytes: out, expectCover: !!apic };
}

/**
 * Главная функция. cover = {mode:'keep'|'replace'|'remove', blob?}.
 * Успех:  {ok:true, bytes:Uint8Array, ext, engine, warning?, coverPreview?}
 * Отказ:  {ok:false, reason, detail}
 */
export async function writeTags(bytes, ext, tags, cover, { onProgress } = {}) {
  ext = String(ext || 'mp3').toLowerCase();
  if (!(bytes instanceof Uint8Array) || !bytes.length) return { ok: false, reason: 'readEmpty' };
  if (bytes.length > core.MAX_BYTES) return { ok: false, reason: 'tooLarge' };
  const mode = (cover && cover.mode) || 'keep';
  audit('tags.write.start', { ext, mode, size: bytes.length });

  /* --- MP3: быстрый путь без wasm --- */
  if (ext === 'mp3') {
    try {
      const r = await writeMp3Id3(bytes, tags, cover);
      const verified = hasCover(r.bytes, 'mp3');
      let warning = null;
      if (r.expectCover !== verified) {
        warning = 'coverVerify';
        console.warn('[TagMux] verify mismatch: ожидали cover=' + r.expectCover + ', получили ' + verified);
        audit('tags.verify.miss', { ext, expected: r.expectCover, got: verified });
      }
      audit('tags.write.ok', { ext, mode, engine: 'id3', cover: verified });
      return { ok: true, bytes: r.bytes, ext, engine: 'id3', warning };
    } catch (e) {
      const msg = String(e && e.message || e);
      if (mode === 'replace' && /cover|image|jpeg|decode|toBlob/i.test(msg)) {
        console.warn('[TagMux] новая обложка не декодируется:', msg);
        return { ok: false, reason: 'coverDecode', detail: msg };
      }
      console.warn('[TagMux] ID3-путь не удался, иду через FFmpeg stream-copy:', msg);
      // fallthrough → FFmpeg (keep там копирует потоки без парсинга — надёжнее)
    }
  }

  /* --- FFmpeg: матрица контейнеров --- */
  const inName = 'in.' + ext, outName = 'out.' + ext;
  const inputs = [{ name: inName, data: bytes }];
  const meta = metaArgs(tags);
  const id3ver = ext === 'mp3' ? ['-id3v2_version', '3'] : [];
  let args, expectCover = false, coverPreview = null;
  try {
    if (mode === 'keep') {
      // все потоки копируются, включая attached_pic
      args = ['-i', inName, '-map', '0', '-c', 'copy', ...meta, ...id3ver, '-y', outName];
      expectCover = hasCover(bytes, ext);
    } else if (mode === 'remove') {
      args = ['-i', inName, '-map', '0:a', '-c:a', 'copy', ...meta, ...id3ver, '-y', outName];
      expectCover = false;
    } else { // replace
      let j;
      try { j = await toJpeg(cover.blob); }
      catch (e) { return { ok: false, reason: 'coverDecode', detail: String(e && e.message) }; }
      coverPreview = j.blob;
      if (ext === 'wav') {
        // WAV не несёт обложку стандартно — честно предупреждаем, теги пишем.
        args = ['-i', inName, '-map', '0:a', '-c:a', 'copy', ...meta, '-y', outName];
        expectCover = false;
      } else if (ext === 'ogg') {
        // OGG/Opus: attached_pic не поддерживается → vorbiscomment PICTURE.
        const b64 = flacPictureB64(j.bytes, j.width, j.height);
        args = ['-i', inName, '-map', '0:a', '-c:a', 'copy', ...meta, '-metadata', 'METADATA_BLOCK_PICTURE=' + b64, '-y', outName];
        expectCover = true;
      } else {
        inputs.push({ name: 'cover.jpg', data: j.bytes });
        args = ['-i', inName, '-i', 'cover.jpg', '-map', '0:a', '-map', '1:v',
          '-c', 'copy', '-disposition:v', 'attached_pic', ...meta, ...id3ver, '-y', outName];
        expectCover = true;
      }
    }
    const out = await core.run({ inputs, args, outName, onProgress });
    /* КЛЮЧЕВАЯ ПРОВЕРКА: run() не бросает, а возвращает результат. */
    if (!out || out.ok === false) {
      const reason = (out && out.reason) || 'writeFailed';
      const detail = out && out.detail;
      console.error('[TagMux] FFmpeg отказал:', reason, detail || '');
      audit('tags.write.fail', { ext, mode, reason });
      if (mode === 'replace' && COVER_SUSPECT.has(reason)) {
        return { ok: false, reason: 'coverEmbed', detail: detail || reason };
      }
      return { ok: false, reason, detail };
    }
    const outBytes = out.bytes;
    if (!(outBytes instanceof Uint8Array) || !outBytes.length) {
      console.error('[TagMux] FFmpeg вернул не байты — запись отменена');
      audit('tags.write.fail', { ext, mode, reason: 'writeEmpty' });
      return { ok: false, reason: 'writeEmpty', detail: 'FFmpeg вернул пустой результат' };
    }
    let warning = null;
    const verified = hasCover(outBytes, ext);
    if (verified !== expectCover) {
      warning = 'coverVerify';
      console.warn(`[TagMux] verify mismatch (${ext}): ожидали ${expectCover}, получили ${verified}`);
      audit('tags.verify.miss', { ext, expected: expectCover, got: verified });
    }
    if (mode === 'replace' && ext === 'wav') warning = 'coverUnsupported';
    audit('tags.write.ok', { ext, mode, engine: 'ffmpeg', cover: verified, warning });
    return { ok: true, bytes: outBytes, ext, engine: 'ffmpeg', warning, coverPreview };
  } catch (e) {
    const msg = String(e && e.message || e);
    console.error('[TagMux] запись тегов провалилась:', msg);
    audit('tags.write.fail', { ext, mode, msg });
    return { ok: false, reason: /FFmpeg недоступен|загрузить/i.test(msg) ? 'engineUnavailable' : 'writeFailed', detail: msg };
  }
}

// TODO: Future Enhancement — запись обложек в APEv2 (WavPack/Musepack).
export default { writeTags, hasCover };