/* ============================================================
ONYX · Источник данных для спектра. Три режима:
1) REAL — AnalyserNode поверх HTML5 Audio (браузер): честный FFT.
2) PROFILE — аудио-отпечаток трека (native-движок в APK):
   RMS-огибающая = ритм/энергия, zero-crossing rate = яркость.
   Считается один раз на трек, кэш в IndexedDB (db.profiles).
3) SIGNATURE — детерминированная сигнатура из хеша трека,
   синхронизированная с позицией (если декод недоступен).
Сервис не знает про UI и никогда не бросает наружу — только числа.
============================================================ */
import db from '../utils/db.js';
import fileService from './fileService.js';
import { mulberry32, hashId, clamp } from '../utils/helpers.js';

const SLICE_BYTES = 768 * 1024;
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const ENV_N = 64;

let ctx = null, analyser = null, srcNode = null, freq = null, attachTried = false;
let currentId = null, profile = null, loadingFor = null;
const mem = new Map();
const sigCache = new Map();

/* ---------- 1. Реальный FFT (только web-движок) ---------- */
export async function attachAudio(el) {
if (srcNode || attachTried || !el) return !!analyser;
attachTried = true;
try {
const AC = window.AudioContext || window.webkitAudioContext;
if (!AC) return false;
ctx = new AC();
try { await ctx.resume(); } catch {}
if (ctx.state !== 'running') {
// Без running-контекста граф замолчит — элемент не трогаем вообще
try { await ctx.close(); } catch {}
ctx = null; attachTried = false;
console.warn('[Viz] AudioContext не запущен — реальный спектр отключён');
return false;
}
srcNode = ctx.createMediaElementSource(el);
srcNode.connect(ctx.destination); // звук гарантированно идёт дальше
try {
analyser = ctx.createAnalyser();
analyser.fftSize = 256;
analyser.smoothingTimeConstant = 0.72;
freq = new Uint8Array(analyser.frequencyBinCount);
srcNode.connect(analyser);
console.log('[Viz] реальный FFT подключён');
} catch (e) { analyser = null; freq = null; console.warn('[Viz] analyser не создан', e); }
document.addEventListener('visibilitychange', () => { if (!document.hidden) resume(); });
return !!analyser;
} catch (e) {
console.warn('[Viz] attachAudio не удался', e);
analyser = null; freq = null;
return false;
}
}
export function resume() { try { if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {}); } catch {} }
export function hasAnalyser() { return !!analyser; }

/* ---------- 2. Отпечаток трека ---------- */
async function computeProfile(track) {
if (track.size && track.size > MAX_SOURCE_BYTES) { console.log('[Viz] файл крупный, профиль пропущен'); return null; }
const bytes = await fileService.readBytes(track);
if (!bytes) return null;
const part = bytes.subarray(0, Math.min(bytes.length, SLICE_BYTES));
const ab = part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength);
const AC = window.AudioContext || window.webkitAudioContext;
if (!AC) return null;
const c = new AC();
let buf;
try { buf = await c.decodeAudioData(ab); }
finally { try { await c.close(); } catch {} }
const data = buf.getChannelData(0);
const hop = Math.max(1, Math.floor(data.length / ENV_N));
const env = [];
let zc = 0, prev = 0;
for (let i = 0; i < ENV_N; i++) {
let sum = 0;
const from = i * hop, to = Math.min(data.length, from + hop);
for (let j = from; j < to; j += 4) { const v = data[j]; sum += v * v; }
env.push(Math.sqrt(sum / Math.max(1, (to - from) / 4)));
}
for (let j = 1; j < data.length; j += 8) {
const v = data[j];
if ((v >= 0 && prev < 0) || (v < 0 && prev >= 0)) zc++;
prev = v;
}
const peak = Math.max(...env) || 1;
const norm = env.map(v => Math.round(clamp(v / peak, 0, 1) * 100) / 100);
const zcr = zc / Math.max(1, data.length / 8);
const tilt = clamp((zcr - 0.02) / 0.12, 0, 1);
console.log(`[Viz] профиль «${track.title}»: tilt=${tilt.toFixed(2)}, окон=${norm.length}`);
return { id: track.id, env: norm, tilt, dur: buf.duration || 0 };
}

export async function setTrack(track) {
currentId = track ? track.id : null;
profile = null;
if (!track) return;
if (mem.has(track.id)) { profile = mem.get(track.id); return; }
if (analyser) return;
if (loadingFor === track.id) return;
loadingFor = track.id;
try {
const cached = db.profiles ? await db.profiles.get(track.id) : null;
if (cached && cached.env && cached.env.length) {
mem.set(track.id, cached);
if (currentId === track.id) profile = cached;
return;
}
const p = await computeProfile(track);
if (p) {
mem.set(track.id, p);
if (currentId === track.id) profile = p;
if (db.profiles) await db.profiles.put(p);
}
} catch (e) {
console.warn('[Viz] профиль недоступен, использую сигнатуру:', e && e.message);
} finally { loadingFor = null; }
}

/* ---------- 3. Сигнатура (стабильна для трека) ---------- */
function signature(id) {
if (sigCache.has(id)) return sigCache.get(id);
const rng = mulberry32(parseInt(hashId(id || 'x').slice(1), 36) || 1);
const sig = { f: [], ph: [], w: [] };
for (let i = 0; i < 8; i++) {
sig.f.push(1.1 + rng() * 2.6);
sig.ph.push(rng() * Math.PI * 2);
sig.w.push(0.55 + rng() * 0.45);
}
sigCache.set(id, sig);
if (sigCache.size > 200) sigCache.delete(sigCache.keys().next().value);
return sig;
}

/* ---------- Выдача полос ---------- */
const EDGES = [0, 4, 10, 22, 48, 96, 128];
export function bands(id, position, n = 5) {
const out = new Array(n).fill(0.16);
const pos = Number.isFinite(position) ? position : 0;
// 1) реальный спектр
if (analyser && freq) {
try {
analyser.getByteFrequencyData(freq);
const bins = freq.length;
let energy = 0;
for (let i = 0; i < n; i++) {
const a = Math.floor(EDGES[i] / 128 * bins), b = Math.max(a + 1, Math.floor(EDGES[i + 1] / 128 * bins));
let s = 0; for (let j = a; j < b; j++) s += freq[j];
const v = s / (b - a) / 255;
out[i] = clamp(Math.pow(v, 0.78) * 1.15, 0.04, 1);
energy += out[i];
}
// Тишина в реальном потоке — не даём полосам замереть насмерть
if (energy < 0.12) return signatureBands(id, pos, n);
return out;
} catch (e) { console.warn('[Viz] getByteFrequencyData', e); }
}
// 2) отпечаток трека
if (profile && profile.id === id && profile.env && profile.env.length) {
const N = profile.env.length;
const step = Math.max(0.05, (profile.dur || 30) / N);
const f = pos / step;
const i0 = Math.floor(f) % N, i1 = (i0 + 1) % N, k = f - Math.floor(f);
const energy = profile.env[i0] * (1 - k) + profile.env[i1] * k;
const tilt = Number.isFinite(profile.tilt) ? profile.tilt : 0.5;
for (let i = 0; i < n; i++) {
const x = n > 1 ? i / (n - 1) : 0;
const w = (1 - tilt) * Math.pow(1 - x, 1.3) + tilt * Math.pow(x, 1.3) + 0.28;
const flutter = 0.82 + 0.28 * Math.abs(Math.sin(pos * (2.1 + i * 0.7) + i));
out[i] = clamp(0.1 + energy * w * flutter * 1.25, 0.05, 1);
}
return out;
}
// 3) сигнатура
return signatureBands(id, pos, n);
}
function signatureBands(id, pos, n) {
const sig = signature(id), out = new Array(n);
for (let i = 0; i < n; i++) {
const s = Math.abs(Math.sin(pos * sig.f[i] + sig.ph[i]));
out[i] = clamp(0.16 + s * 0.72 * sig.w[i], 0.05, 1);
}
return out;
}

export function mode() { return analyser ? 'real' : (profile ? 'profile' : 'signature'); }
export default { attachAudio, resume, hasAnalyser, setTrack, bands, mode };