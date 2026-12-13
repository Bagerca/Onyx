// js/services/audioService.js
/* ============================================================
ONYX · Аудио-движок: FFmpeg.wasm (ST-core, офлайн-совместим).
Точная обрезка (re-encode) + запись тегов (-c:a copy).
Fallback: Web Audio decode → WAV, если FFmpeg недоступен.
ОПТИМИЗАЦИЯ ПАМЯТИ: ленивая загрузка, прямые same-origin URL,
троттлинг прогресса, авто-выгрузка ядра, лимит по RAM.
НАДЁЖНОСТЬ: код возврата ff.exec() проверяется (раньше игнорировался),
каждый этап логируется — вход/аргументы/код выхода/выход.
============================================================ */
import { importFirst, clamp01, mimeFor } from '../utils/loader.js';

const FFMPEG_BASES = ['js/vendor/ffmpeg', 'https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.15/dist/esm'];
const UTIL_BASES = ['js/vendor/util', 'https://cdn.jsdelivr.net/npm/@ffmpeg/util@0.12.2/dist/esm'];
const CORE_BASES = ['assets/ffmpeg', 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm'];
const LOW_MEM = (navigator.deviceMemory || 4) <= 4;
const MAX_BYTES = (LOW_MEM ? 120 : 200) * 1024 * 1024;
const IDLE_UNLOAD_MS = 90000;
const PROGRESS_STEP_MS = 100;

let ffmpeg = null, loading = null, chain = Promise.resolve(), currentReject = null;
let idleTimer = 0, jobs = 0, lastProgressAt = 0;

function enqueue(fn) {
const run = chain.then(fn, fn);
chain = run.catch(() => {});
return run;
}

export function isReady() { return !!ffmpeg; }

function scheduleIdleUnload() {
clearTimeout(idleTimer);
idleTimer = setTimeout(() => {
if (jobs > 0 || !ffmpeg) return;
console.log('[Audio] простой — выгружаю FFmpeg, освобождаю память');
unload();
}, IDLE_UNLOAD_MS);
}

export function unload() {
clearTimeout(idleTimer); idleTimer = 0;
if (ffmpeg) { try { ffmpeg.terminate(); } catch {} }
ffmpeg = null; loading = null;
}

export function cancel() {
if (currentReject) { currentReject(new Error('cancelled')); currentReject = null; }
unload();
}

/**
* Загрузка ядра. Прогресс-колбэк троттлится.
* Локальные файлы подключаем напрямую (без Blob-копий).
*/
export async function ensureFFmpeg(onProgress = () => {}) {
if (ffmpeg) { scheduleIdleUnload(); return ffmpeg; }
if (loading) return loading;
loading = (async () => {
const t0 = performance.now();
console.log('[Audio] загрузка FFmpeg.wasm…');
const { mod: ffMod, url: ffUrl } = await importFirst(FFMPEG_BASES.map(b => b + '/index.js'));
console.log('[Audio] ffmpeg module:', ffUrl);
const { FFmpeg } = ffMod;
const inst = new FFmpeg();
inst.on('progress', e => {
const now = performance.now();
if (now - lastProgressAt < PROGRESS_STEP_MS) return;
lastProgressAt = now;
try { onProgress(clamp01(e.progress)); } catch {}
});
inst.on('log', e => { if (e.type === 'error') console.warn('[FFmpeg]', e.message); });
const local = ffUrl.includes('js/vendor/ffmpeg');
let loaded = false;
if (local) {
try {
const coreBase = new URL('assets/ffmpeg/', location.href).href;
await inst.load({
coreURL: coreBase + 'ffmpeg-core.js',
wasmURL: coreBase + 'ffmpeg-core.wasm',
classWorkerURL: new URL('worker.js', ffUrl).href
});
loaded = true;
console.log('[Audio] ядро подключено напрямую (без Blob-копий)');
} catch (e) {
console.warn('[Audio] прямое подключение не удалось, пробую Blob', e && e.message);
}
}
if (!loaded) {
const { mod: uMod } = await importFirst(UTIL_BASES.map(b => b + '/index.js'));
const { toBlobURL } = uMod;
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
try { opts.classWorkerURL = await toBlobURL(ffUrl.replace(/index\.js$/, 'worker.js'), 'text/javascript'); }
catch (e) { console.warn('[Audio] worker blob не создан, пробую default', e && e.message); }
await inst.load(opts);
}
ffmpeg = inst;
console.log(`[Audio] FFmpeg готов за ${Math.round(performance.now() - t0)} мс`);
scheduleIdleUnload();
return inst;
})();
try { return await loading; } finally { loading = null; }
}

function guardSize(bytes) {
if (bytes && bytes.byteLength > MAX_BYTES) {
const e = new Error('Файл слишком большой для обработки на этом устройстве');
e.code = 'tooLarge';
throw e;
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
jobs++; clearTimeout(idleTimer);
const t0 = performance.now();
try {
const ff = await ensureFFmpeg(onProgress);
const input = 'input.' + ext, output = 'output.' + outExt;
await ff.writeFile(input, bytes);
console.log(`[Audio] trim: ${ext} → ${outExt}, ${Math.max(0, start).toFixed(2)}–${Math.max(start, end).toFixed(2)} с, вход ${bytes.byteLength} Б`);
const args = ['-ss', Math.max(0, start).toFixed(3), '-to', Math.max(start, end).toFixed(3), '-i', input,
...(CODECS[outExt] || CODECS.wav), '-y', output];
console.log('[Audio] trim exec:', args.join(' '));
const ret = await ff.exec(args);
console.log('[Audio] trim exec код:', ret);
if (ret !== 0) { const e = new Error('ffmpeg trim exit ' + ret); e.code = 'ffmpegExec'; throw e; }
const data = await ff.readFile(output);
console.log(`[Audio] trim готов: выход ${data.byteLength} Б за ${Math.round(performance.now() - t0)} мс`);
try { await ff.deleteFile(input); await ff.deleteFile(output); } catch {}
return { bytes: data, ext: outExt };
} catch (e) {
if (String(e && e.message).includes('cancelled')) throw e;
console.warn('[Audio] FFmpeg trim недоступен, fallback WAV', e && e.message);
return fallbackTrimWav(bytes, start, end);
} finally {
jobs--; scheduleIdleUnload();
}
});
}

export async function writeTags({ bytes, ext, tags, coverBlob = null, onProgress = () => {} }) {
guardSize(bytes);
return enqueue(async () => {
jobs++; clearTimeout(idleTimer);
const t0 = performance.now();
try {
const ff = await ensureFFmpeg(onProgress);
const input = 'input.' + ext, output = 'output.' + ext;
await ff.writeFile(input, bytes);
console.log(`[Audio] writeTags: ${ext}, вход ${bytes.byteLength} Б, обложка ${coverBlob ? coverBlob.size + ' Б' : 'нет'}`);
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
const run = async withCover => {
const args = buildArgs(withCover);
console.log('[Audio] writeTags exec:', args.join(' '));
const ret = await ff.exec(args);
console.log('[Audio] writeTags exec код:', ret);
if (ret !== 0) { const e = new Error('ffmpeg writeTags exit ' + ret); e.code = 'ffmpegExec'; throw e; }
};
try {
await run(hasCover);
} catch (e) {
if (hasCover) {
console.warn('[Audio] запись с обложкой не удалась, повторяю без обложки', e && e.message);
warning = 'coverSkipped';
await run(false);
} else throw e;
}
const data = await ff.readFile(output);
console.log(`[Audio] writeTags готов: выход ${data.byteLength} Б за ${Math.round(performance.now() - t0)} мс`);
try { await ff.deleteFile(input); await ff.deleteFile(output); if (hasCover) await ff.deleteFile('cover.jpg'); } catch {}
return { bytes: data, warning };
} catch (e) {
console.error('[Audio] writeTags ошибка:', e && e.message);
throw e;
} finally {
jobs--; scheduleIdleUnload();
}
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

export default { ensureFFmpeg, isReady, cancel, unload, trim, writeTags, decodeToBuffer, encodeWav, blobFrom };