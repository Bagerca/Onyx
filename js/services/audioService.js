// js/services/audioService.js
/* ============================================================
ONYX · Аудио-движок: FFmpeg.wasm (ST-core, офлайн-совместим).
ФИКС ОБЛОЖКИ: webp/png/avif приводятся к JPEG в браузере (coverToJpeg),
в wasm всегда -c:v copy. Декодер webp + энкодер mjpeg роняли ядро
(RuntimeError: memory access out of bounds) — этого пути больше нет.
· writeFile ТРАНСФЕРИТ буфер → отдаём копию, исходные байты живы.
· После краша ядро пересоздаётся, повтор на свежем инстансе.
· Отказы воркера приходят строкой → нормализуем в Error.
============================================================ */
import { importFirst, clamp01, mimeFor } from '../utils/loader.js';
import { coverToJpeg } from '../utils/helpers.js';

const FFMPEG_BASES = ['js/vendor/ffmpeg', 'https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.15/dist/esm'];
const UTIL_BASES = ['js/vendor/util', 'https://cdn.jsdelivr.net/npm/@ffmpeg/util@0.12.2/dist/esm'];
const CORE_BASES = ['assets/ffmpeg', 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm'];
const LOW_MEM = (navigator.deviceMemory || 4) <= 4;
const MAX_BYTES = (LOW_MEM ? 120 : 200) * 1024 * 1024;
const IDLE_UNLOAD_MS = 90000;
const PROGRESS_STEP_MS = 100;
const COVER_MAX_SIDE = 1200;

let ffmpeg = null, loading = null, chain = Promise.resolve();
let idleTimer = 0, jobs = 0, lastProgressAt = 0, cancelled = false;

function enqueue(fn) {
const run = chain.then(fn, fn);
chain = run.catch(() => {});
return run;
}

export function isReady() { return !!ffmpeg; }

function copyBytes(u8) { return new Uint8Array(u8); }

function toError(e) {
if (e instanceof Error) return e;
const msg = typeof e === 'string' ? e : ((e && e.message) || String(e));
return new Error(msg);
}
function isCrash(e) {
return /memory access out of bounds|RuntimeError|unreachable|table index|abort\(/i.test(String((e && e.message) || e));
}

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

export function cancel() { cancelled = true; unload(); }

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
if (!bytes || !bytes.byteLength) { const e = new Error('needRescan'); e.code = 'needRescan'; throw e; }
if (bytes.byteLength > MAX_BYTES) {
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

async function execChecked(ff, args, label) {
console.log(`[Audio] ${label} exec:`, args.join(' '));
let ret;
try { ret = await ff.exec(args); }
catch (e) { const err = toError(e); console.error(`[Audio] ${label} exec упал:`, err.message); throw err; }
console.log(`[Audio] ${label} exec код:`, ret);
if (ret !== 0) { const e = new Error(`ffmpeg ${label} exit ${ret}`); e.code = 'ffmpegExec'; throw e; }
return ret;
}

export async function trim({ bytes, ext, start, end, format = 'source', onProgress = () => {} }) {
guardSize(bytes);
cancelled = false;
const outExt = format === 'source' ? ext : format;
return enqueue(async () => {
jobs++; clearTimeout(idleTimer);
const t0 = performance.now();
const input = 'input.' + ext, output = 'output.' + outExt;
const attempt = async () => {
const ff = await ensureFFmpeg(onProgress);
await ff.writeFile(input, copyBytes(bytes));
const args = ['-ss', Math.max(0, start).toFixed(3), '-to', Math.max(start, end).toFixed(3), '-i', input,
...(CODECS[outExt] || CODECS.wav), '-y', output];
await execChecked(ff, args, 'trim');
const data = await ff.readFile(output);
try { await ff.deleteFile(input); await ff.deleteFile(output); } catch {}
return data;
};
try {
console.log(`[Audio] trim: ${ext} → ${outExt}, ${start.toFixed(2)}–${end.toFixed(2)} с, вход ${bytes.byteLength} Б`);
let data;
try { data = await attempt(); }
catch (e) {
if (cancelled || /cancelled/i.test(e.message)) throw e;
console.warn('[Audio] trim попытка 1 не удалась:', e.message, isCrash(e) ? '(краш ядра — пересоздаю)' : '');
unload();
data = await attempt();
}
console.log(`[Audio] trim готов: выход ${data.byteLength} Б за ${Math.round(performance.now() - t0)} мс`);
return { bytes: data, ext: outExt };
} catch (e) {
const err = toError(e);
if (cancelled || /cancelled/i.test(err.message)) throw err;
console.warn('[Audio] FFmpeg trim недоступен, fallback WAV:', err.message);
unload();
return fallbackTrimWav(bytes, start, end);
} finally {
jobs--; scheduleIdleUnload();
}
});
}

export async function writeTags({ bytes, ext, tags, coverBlob = null, onProgress = () => {} }) {
guardSize(bytes);
/* Обложку готовим ДО wasm: только настоящий JPEG, иначе пропускаем. */
let cover = null, preWarning = null;
if (coverBlob) {
try { cover = await coverToJpeg(coverBlob, COVER_MAX_SIDE, 0.92); }
catch (e) { console.warn('[Audio] нормализация обложки упала', e && e.message); }
if (cover) {
console.log(`[Audio] обложка → JPEG ${cover.size} Б (исходник ${coverBlob.size} Б, ${coverBlob.type || '?'})`);
} else {
preWarning = 'coverSkipped';
console.warn('[Audio] обложку не удалось привести к JPEG — теги будут записаны без неё');
}
}
return enqueue(async () => {
jobs++; clearTimeout(idleTimer);
const t0 = performance.now();
const input = 'input.' + ext, output = 'output.' + ext;
try {
console.log(`[Audio] writeTags: ${ext}, вход ${bytes.byteLength} Б, обложка ${cover ? cover.size + ' Б (jpeg)' : 'нет'}`);
const meta = [];
[['title', tags.title], ['artist', tags.artist], ['album', tags.album], ['date', tags.year], ['genre', tags.genre]]
.forEach(([k, v]) => { if (v) meta.push('-metadata', `${k}=${v}`); });
const buildArgs = withCover => {
const a = ['-i', input];
if (withCover) a.push('-i', 'cover.jpg');
a.push('-map', '0:a');
// JPEG уже готов — копирование потока, без декода/энкода в wasm
if (withCover) a.push('-map', '1:v', '-c:v', 'copy', '-disposition:v:0', 'attached_pic');
a.push('-c:a', 'copy', '-map_metadata', '0');
if (ext === 'mp3') a.push('-id3v2_version', '3');
a.push(...meta, '-y', output);
return a;
};
const attempt = async withCover => {
const ff = await ensureFFmpeg(onProgress);
await ff.writeFile(input, copyBytes(bytes));
if (withCover) await ff.writeFile('cover.jpg', new Uint8Array(await cover.arrayBuffer()));
await execChecked(ff, buildArgs(withCover), 'writeTags');
const data = await ff.readFile(output);
try {
await ff.deleteFile(input); await ff.deleteFile(output);
if (withCover) await ff.deleteFile('cover.jpg');
} catch {}
return data;
};
let data, warning = preWarning;
try {
data = await attempt(!!cover);
} catch (e) {
const err = toError(e);
console.warn('[Audio] writeTags попытка 1 не удалась:', err.message, isCrash(err) ? '(краш ядра — пересоздаю)' : '');
unload();
try {
data = await attempt(false);
if (cover) warning = 'coverSkipped';
} catch (e2) {
const err2 = toError(e2);
console.error('[Audio] writeTags попытка 2 не удалась:', err2.message);
unload();
throw err2;
}
}
console.log(`[Audio] writeTags готов: вход ${bytes.byteLength} Б → выход ${data.byteLength} Б за ${Math.round(performance.now() - t0)} мс` + (warning ? ' (обложка пропущена)' : ''));
return { bytes: data, warning };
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