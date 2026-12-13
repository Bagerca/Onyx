/* ============================================================
ONYX · Источник данных для спектра. Четыре режима:
1) NATIVE — реальный FFT из Kotlin-Visualizer (APK, OnyxPlayer):
   16 лог-полос приходят событием "fft", свежесть ≤600 мс.
2) REAL — AnalyserNode поверх HTML5 Audio (браузер): честный FFT.
3) PROFILE — аудио-отпечаток трека (fallback без анализатора):
   RMS-огибающая = ритм/энергия, zero-crossing rate = яркость.
4) SIGNATURE — детерминированная сигнатура из хеша трека.
Плюс: хуки графа для web-эквалайзера (setEqChain / context).
Сервис не знает про UI и никогда не бросает наружу — только числа.
============================================================ */
import db from '../utils/db.js';
import fileService from './fileService.js';
import { mulberry32, hashId, clamp } from '../utils/helpers.js';

const SLICE_BYTES = 768 * 1024;
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const ENV_N = 64;
const NATIVE_TTL_MS = 600;

let ctx = null, analyser = null, srcNode = null, freq = null, attachTried = false;
let eqIn = null, eqOut = null;
let currentId = null, profile = null, loadingFor = null;
let nativeArr = null, nativeTs = 0;
const mem = new Map();
const sigCache = new Map();

/* ---------- 0. Нативный FFT (OnyxPlayer) ---------- */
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
    let s = 0; for (let j = a; j < b; j++) s += nativeArr[j];
    out[i] = clamp(s / (b - a), 0.04, 1);
  }
  return out;
}

/* ---------- Граф Web Audio: хуки для EQ ---------- */
export function context() { return ctx; }

export function setEqChain(input, output) {
  eqIn = input || null; eqOut = output || null;
  rewire();
}

function rewire() {
  if (!srcNode || !ctx) return;
  try { srcNode.disconnect(); } catch {}
  try { if (analyser) analyser.disconnect(); } catch {}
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

/* ---------- 1. Реальный FFT (web-движок) ---------- */
export async function attachAudio(el) {
  if (srcNode || attachTried || !el) return !!analyser;
  attachTried = true;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    try { await ctx.resume(); } catch {}
    if (ctx.state !== 'running') {
      try { await ctx.close(); } catch {}
      ctx = null; attachTried = false;
      console.warn('[Viz] AudioContext не запущен — реальный спектр отключён');
      return false;
    }
    srcNode = ctx.createMediaElementSource(el);
    try {
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      freq = new Uint8Array(analyser.frequencyBinCount);
    } catch (e) { analyser = null; freq = null; console.warn('[Viz] analyser не создан', e); }
    rewire(); // звук гарантированно идёт дальше (через EQ-цепь, если есть)
    console.log('[Viz] web-граф подключён' + (analyser ? ', реальный FFT' : ''));
    window.dispatchEvent(new CustomEvent('onyx:audiograph'));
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
  if (analyser || nativeFresh()) return;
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
  // 0) нативный FFT — приоритет в APK
  if (nativeFresh()) return resampleNative(n);
  // 1) реальный спектр (web)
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

export function mode() {
  if (nativeFresh()) return 'native';
  if (analyser) return 'real';
  return profile ? 'profile' : 'signature';
}

export default { attachAudio, resume, hasAnalyser, setTrack, bands, mode, pushNativeBands, context, setEqChain };