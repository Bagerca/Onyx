/* ============================================================
   ONYX · Аудио-движок: FFmpeg.wasm (ST-core, офлайн-совместим).
   Точная обрезка (re-encode) + запись тегов (-c:a copy).
   Fallback: Web Audio decode → WAV, если FFmpeg недоступен.
   Очередка задач, прогресс, отмена, защита памяти.
   ============================================================ */
import { importFirst, clamp01, mimeFor } from '../utils/loader.js';
import { extOf } from '../utils/helpers.js';

const FFMPEG_BASES = ['js/vendor/ffmpeg', 'https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.15/dist/esm'];
const UTIL_BASES = ['js/vendor/util', 'https://cdn.jsdelivr.net/npm/@ffmpeg/util@0.12.2/dist/esm'];
const CORE_BASES = ['assets/ffmpeg', 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm'];
const MAX_BYTES = 200 * 1024 * 1024;

let ffmpeg = null, loading = null, util = null, chain = Promise.resolve(), currentReject = null;

function enqueue(fn) {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}
export function isReady() { return !!ffmpeg; }
export function cancel() {
  if (ffmpeg) { try { ffmpeg.terminate(); } catch {} ffmpeg = null; loading = null; }
  if (currentReject) { currentReject(new Error('cancelled')); currentReject = null; }
}
export async function ensureFFmpeg(onProgress = () => {}) {
  if (ffmpeg) return ffmpeg;
  if (loading) return loading;
  loading = (async () => {
    console.log('[Audio] загрузка FFmpeg.wasm…');
    const { mod: ffMod, url: ffUrl } = await importFirst(FFMPEG_BASES.map(b => b + '/index.js'));
    const { mod: uMod } = await importFirst(UTIL_BASES.map(b => b + '/index.js'));
    util = uMod;
    const { FFmpeg } = ffMod;
    const { toBlobURL } = uMod;
    const inst = new FFmpeg();
    inst.on('progress', e => onProgress(clamp01(e.progress)));
    inst.on('log', e => { if (e.type === 'error') console.warn('[FFmpeg]', e.message); });
    let coreURL = null, wasmURL = null, coreErr;
    for (const base of CORE_BASES) {
      try {
        coreURL = await toBlobURL(base + '/ffmpeg-core.js', 'text/javascript');
        wasmURL = await toBlobURL(base + '/ffmpeg-core.wasm', 'application/wasm');
        break;
      } catch (e) { coreErr = e; console.warn('[Audio] core недоступен:', base); }
    }
    if (!coreURL) throw coreErr || new Error('FFmpeg core не загружен');
    const opts = { coreURL, wasmURL };
    try {
      const workerUrl = ffUrl.replace(/index\.js$/, 'worker.js');
      opts.classWorkerURL = await toBlobURL(workerUrl, 'text/javascript');
    } catch (e) { console.warn('[Audio] worker blob не создан, пробуем default', e); }
    await inst.load(opts);
    ffmpeg = inst;
    console.log('[Audio] FFmpeg готов');
    return inst;
  })();
  try { return await loading; } finally { loading = null; }
}
function guardSize(bytes) {
  if (bytes && bytes.byteLength > MAX_BYTES) {
    const e = new Error('Файл слишком большой для обработки в браузере (>200 МБ)'); e.code = 'tooLarge'; throw e;
  }
}
const CODECS = {
  mp3: ['-c:a', 'libmp3lame', '-q:a', '0'],
  m4a: ['-c:a', 'aac', '-b:a', '256k'],
  aac: ['-c:a', 'aac', '-b:a', '256k'],
  ogg: ['-c:a', 'libvorbis', '-q:a', '6'],
  opus: ['-c:a', 'libopus', '-b:a', '160k'],
  flac: ['-c:a', 'flac', '-compression_level', '8'],
  wav: ['-c:a', 'pcm_s16le']
};
export async function trim({ bytes, ext, start, end, format = 'source', onProgress = () => {} }) {
  guardSize(bytes);
  const outExt = format === 'source' ? ext : format;
  return enqueue(async () => {
    try {
      const ff = await ensureFFmpeg(onProgress);
      const input = 'input.' + ext, output = 'output.' + outExt;
      await ff.writeFile(input, bytes);
      const args = ['-ss', Math.max(0, start).toFixed(3), '-to', Math.max(start, end).toFixed(3), '-i', input,
        ...(CODECS[outExt] || CODECS.wav), '-y', output];
      console.log('[Audio] trim', args.join(' '));
      await ff.exec(args);
      const data = await ff.readFile(output);
      try { await ff.deleteFile(input); await ff.deleteFile(output); } catch {}
      return { bytes: data, ext: outExt };
    } catch (e) {
      if (String(e && e.message).includes('cancelled')) throw e;
      console.warn('[Audio] FFmpeg trim недоступен, fallback WAV', e);
      return fallbackTrimWav(bytes, start, end);
    }
  });
}
export async function writeTags({ bytes, ext, tags, coverBlob = null, onProgress = () => {} }) {
  guardSize(bytes);
  return enqueue(async () => {
    const ff = await ensureFFmpeg(onProgress);
    const input = 'input.' + ext, output = 'output.' + ext;
    await ff.writeFile(input, bytes);
    const meta = [];
    [['title', tags.title], ['artist', tags.artist], ['album', tags.album], ['date', tags.year], ['genre', tags.genre]]
      .forEach(([k, v]) => { if (v) meta.push('-metadata', `${k}=${v}`); });
    const hasCover = !!coverBlob;
    const buildArgs = withCover => {
      const a = ['-i', input];
      if (withCover) a.push('-i', 'cover.jpg');
      a.push('-map', '0:a');
      if (withCover) a.push('-map', '1', '-c:v', 'mjpeg', '-disposition:v', 'attached_pic');
      a.push('-c:a', 'copy');
      if (ext === 'mp3') a.push('-id3v2_version', '3');
      a.push(...meta, '-y', output);
      return a;
    };
    if (hasCover) await ff.writeFile('cover.jpg', new Uint8Array(await coverBlob.arrayBuffer()));
    let warning = null;
    try {
      await ff.exec(buildArgs(hasCover));
    } catch (e) {
      if (hasCover) {
        console.warn('[Audio] запись с обложкой не удалась, повторяю без обложки', e);
        warning = 'coverSkipped';
        await ff.exec(buildArgs(false));
      } else throw e;
    }
    const data = await ff.readFile(output);
    try { await ff.deleteFile(input); await ff.deleteFile(output); if (hasCover) await ff.deleteFile('cover.jpg'); } catch {}
    return { bytes: data, warning };
  });
}
/* --- Fallback без FFmpeg: decode → slice → WAV --- */
export async function decodeToBuffer(bytes) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  try { return await ctx.decodeAudioData(bytes.slice ? bytes.slice(0) : bytes.buffer.slice(0)); }
  finally { try { await ctx.close(); } catch {} }
}
export function encodeWav(buffer) {
  const ch = buffer.numberOfChannels, len = buffer.length, sr = buffer.sampleRate;
  const bytes = 44 + len * ch * 2, ab = new ArrayBuffer(bytes), v = new DataView(ab);
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); v.setUint32(4, bytes - 8, true); ws(8, 'WAVE'); ws(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true);
  ws(36, 'data'); v.setUint32(40, len * ch * 2, true);
  const chans = []; for (let c = 0; c < ch; c++) chans.push(buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < len; i++) for (let c = 0; c < ch; c++) {
    const s = Math.max(-1, Math.min(1, chans[c][i]));
    v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7FFF, true); o += 2;
  }
  return new Uint8Array(ab);
}
async function fallbackTrimWav(bytes, start, end) {
  const buffer = await decodeToBuffer(bytes);
  const sr = buffer.sampleRate;
  const s = Math.max(0, Math.floor(start * sr)), e = Math.min(buffer.length, Math.ceil(end * sr));
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  const sliced = ctx.createBuffer(buffer.numberOfChannels, Math.max(1, e - s), sr);
  for (let c = 0; c < buffer.numberOfChannels; c++) sliced.copyToChannel(buffer.getChannelData(c).subarray(s, e), c);
  try { await ctx.close(); } catch {}
  return { bytes: encodeWav(sliced), ext: 'wav', fallback: true };
}
export function blobFrom(bytes, ext) { return new Blob([bytes], { type: mimeFor(ext) }); }
export default { ensureFFmpeg, isReady, cancel, trim, writeTags, decodeToBuffer, encodeWav, blobFrom };