// js/services/visualizerService.js
/* ============================================================
ONYX · Источник данных для спектра.
computeProfile читает голову файла; при отказе (m4a с moov в
конце) decodeProbe дочитывает целиком — раньше профиль просто
не строился и полосы жили на сигнатуре.
Профиль кэшируется по id и инвалидируется по mtime.
setTrack вызывается плеером только когда профиль действительно
нужен (нет нативного FFT и спектр включён).
ИЗМЕНЕНО (общий кэш декода): тяжёлое чтение+декод+огибающая уехали
в audio/analysisCache.js — один AudioBuffer на версию трека для
Norm И Viz (раньше в логе было два «читаю целиком» на один m4a).
Формулы окон/zcr/tilt не менялись — характер спектра прежний.
ВАЖНО: ранний выход setTrack (analyser || nativeFresh()) сохранён —
в браузере с реальным FFT профиль НЕ считается вовсе.
============================================================ */
import db from '../utils/db.js';
import { analyzeTrack } from './audio/analysisCache.js';
import { mulberry32, hashId, clamp } from '../utils/helpers.js';
const NATIVE_TTL_MS = 600;
let ctx = null, analyser = null, srcNode = null, freq = null, attachTried = false;
let eqIn = null, eqOut = null;
let currentId = null, profile = null, loadingFor = null;
let nativeArr = null, nativeTs = 0;
const mem = new Map();
const sigCache = new Map();
export function pushNativeBands(arr) {
if (!arr || !arr.length) return;
nativeArr = Float32Array.from(arr, v => clamp(Number(v) || 0, 0, 1));
nativeTs = performance.now();
}
function nativeFresh() { return nativeArr && performance.now() - nativeTs < NATIVE_TTL_MS; }
function resampleNative(n) {
const L = nativeArr.length, out = new Array(n);
for (let i = 0; i < n; i++) {
const a = Math.floor(i * L / n), b = Math.max(a + 1, Math.floor((i + 1) * L / n));
let s = 0;
for (let j = a; j < b; j++) s += nativeArr[j];
out[i] = clamp(s / (b - a), 0.04, 1);
}
return out;
}
export function context() { return ctx; }
export function setEqChain(input, output) { eqIn = input || null; eqOut = output || null; rewire(); }
function rewire() {
if (!srcNode || !ctx) return;
try { srcNode.disconnect(); } catch (_) { /* noop */ }
try { if (analyser) analyser.disconnect(); } catch (_) { /* noop */ }
try {
if (eqIn && eqOut) {
srcNode.connect(eqIn);
eqOut.connect(ctx.destination);
if (analyser) eqOut.connect(analyser);
} else {
srcNode.connect(ctx.destination);
if (analyser) srcNode.connect(analyser);
}
} catch (e) { console.warn('[Viz] rewire', e); }
}
export async function attachAudio(el) {
if (srcNode || attachTried || !el) return !!analyser;
attachTried = true;
try {
const AC = window.AudioContext || window.webkitAudioContext;
if (!AC) return false;
ctx = new AC();
try { await ctx.resume(); } catch (_) { /* noop */ }
if (ctx.state !== 'running') {
try { await ctx.close(); } catch (_) { /* noop */ }
ctx = null;
attachTried = false;
console.warn('[Viz] AudioContext не запущен — реальный спектр отключён');
return false;
}
srcNode = ctx.createMediaElementSource(el);
try {
analyser = ctx.createAnalyser();
analyser.fftSize = 256;
analyser.smoothingTimeConstant = 0.72;
freq = new Uint8Array(analyser.frequencyBinCount);
} catch (e) {
analyser = null; freq = null;
console.warn('[Viz] analyser не создан', e);
}
rewire();
console.log('[Viz] web-граф подключён' + (analyser ? ', реальный FFT' : ''));
window.dispatchEvent(new CustomEvent('onyx:audiograph'));
return !!analyser;
} catch (e) {
console.warn('[Viz] attachAudio не удался', e);
analyser = null; freq = null;
return false;
}
}
export function resume() {
try { if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {}); } catch (_) { /* noop */ }
}
export function hasAnalyser() { return !!analyser; }
async function computeProfile(track) {
/* Общий анализ: если Norm уже считает этот трек — ждём ту же работу. */
const res = await analyzeTrack(track, { consumer: 'Viz' });
if (!res || !res.env || !res.env.length) return null;
console.log(`[Viz] профиль «${track.title}»: tilt=${res.tilt.toFixed(2)} (${res.source === 'full' ? 'весь файл' : 'голова'})`);
return { id: track.id, env: res.env, tilt: res.tilt, dur: res.dur || 0, mtime: track.mtime || 0 };
}
function stale(rec, track) {
if (!rec) return true;
return !!(rec.mtime && track.mtime && rec.mtime !== track.mtime);
}
export async function setTrack(track) {
currentId = track ? track.id : null;
profile = null;
if (!track) return;
const hit = mem.get(track.id);
if (hit && !stale(hit, track)) { profile = hit; return; }
if (analyser || nativeFresh()) return;
if (loadingFor === track.id) return;
loadingFor = track.id;
try {
const cached = db.profiles ? await db.profiles.get(track.id) : null;
if (cached && cached.env && cached.env.length && !stale(cached, track)) {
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
} finally {
loadingFor = null;
}
}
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
const EDGES = [0, 4, 10, 22, 48, 96, 128];
export function bands(id, position, n = 5) {
const out = new Array(n).fill(0.16);
const pos = Number.isFinite(position) ? position : 0;
if (nativeFresh()) return resampleNative(n);
if (analyser && freq) {
try {
analyser.getByteFrequencyData(freq);
const bins = freq.length;
let energy = 0;
for (let i = 0; i < n; i++) {
const a = Math.floor(EDGES[i] / 128 * bins), b = Math.max(a + 1, Math.floor(EDGES[i + 1] / 128 * bins));
let s = 0;
for (let j = a; j < b; j++) s += freq[j];
const v = s / (b - a) / 255;
out[i] = clamp(Math.pow(v, 0.78) * 1.15, 0.04, 1);
energy += out[i];
}
if (energy < 0.12) return signatureBands(id, pos, n);
return out;
} catch (e) { console.warn('[Viz] getByteFrequencyData', e); }
}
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
export function mode() {
if (nativeFresh()) return 'native';
if (analyser) return 'real';
return profile ? 'profile' : 'signature';
}
export default { attachAudio, resume, hasAnalyser, setTrack, bands, mode, pushNativeBands, context, setEqChain };