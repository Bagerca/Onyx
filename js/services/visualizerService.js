// js/services/visualizerService.js
/* ============================================================
ONYX · Источник данных для спектра + МАСТЕР-ТРАКТ громкости.
Профиль трека считается через audio/analysisCache (общий декод
с нормализацией по СТАРОЙ лёгкой ветке — она не тронута: whole-file
LUFS живёт отдельно в audio/loudnessScan.js и не меняет характер
спектра).

ИЗМЕНЕНО (уровень C): добавлен мастер-тракт подъёма.
HTML5-громкость умеет только ослаблять (audio.volume ≤ 1), поэтому
gain > 1 из нормализации реализуется здесь: GainNode → лимитер
(DynamicsCompressor с почти нулевой атакой) → destination.
Лимитер не даёт клиппинг, когда пики трека выше запаса.
· setMasterGain(dB) — 0 = прозрачно (тракт ВЫКЛЮЧАЕТСЯ из графа,
  никакой окраски компрессором в обычном режиме);
· значение переживает attach: до появления графа оно запоминается;
· analyser подключается ПОСЛЕ лимитера — спектр видит реальный
  выход, а не то, что было до усиления.
Порядок цепи: src → [EQ] → [gain → limiter] → destination.

ИЗМЕНЕНО (надёжность): rewire теперь снимает и исходящие связи
eqOut. Прежде при переключении «EQ → без EQ» старое соединение
eqOut→destination оставалось висеть (двойной тракт).
============================================================ */
import db from '../utils/db.js';
import { analyzeTrack } from './audio/analysisCache.js';
import { mulberry32, hashId, clamp } from '../utils/helpers.js';

const NATIVE_TTL_MS = 600;
const MASTER_MAX_DB = 18;
const MASTER_EPS = 0.05;

let ctx = null, analyser = null, srcNode = null, freq = null, attachTried = false;
let eqIn = null, eqOut = null;
let masterGain = null, limiter = null, masterBuilt = false, masterDb = 0;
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

/* ---------- мастер-тракт подъёма (уровень C) ---------- */
function ensureMaster() {
  if (!ctx || masterBuilt) return;
  try {
    masterGain = ctx.createGain();
    masterGain.gain.value = Math.pow(10, masterDb / 20);
    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1.5;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.08;
    masterBuilt = true;
  } catch (e) {
    console.warn('[Viz] мастер-тракт не создан:', e && e.message);
    masterGain = null; limiter = null; masterBuilt = false;
  }
}

function applyMaster() {
  if (!masterGain || !ctx) return;
  try {
    masterGain.gain.setTargetAtTime(Math.pow(10, masterDb / 20), ctx.currentTime, 0.03);
  } catch (e) { console.warn('[Viz] master gain', e && e.message); }
}

/**
 * Подъём громкости в dB (0 = выключено, тракт исключается из графа).
 * Работает и до появления графа: значение применится при attach.
 */
export function setMasterGain(db) {
  const next = clamp(Number(db) || 0, 0, MASTER_MAX_DB);
  const wasOn = masterDb > MASTER_EPS, isOn = next > MASTER_EPS;
  masterDb = next;
  if (!ctx) return;
  ensureMaster();
  if (wasOn !== isOn) rewire();
  applyMaster();
}

export function masterGainDb() { return masterDb; }

function rewire() {
  if (!srcNode || !ctx) return;
  try { srcNode.disconnect(); } catch (_) { /* noop */ }
  try { if (analyser) analyser.disconnect(); } catch (_) { /* noop */ }
  try { if (eqOut) eqOut.disconnect(); } catch (_) { /* noop */ }
  try { if (masterGain) masterGain.disconnect(); } catch (_) { /* noop */ }
  try { if (limiter) limiter.disconnect(); } catch (_) { /* noop */ }
  try {
    let tail = srcNode;
    if (eqIn && eqOut) { srcNode.connect(eqIn); tail = eqOut; }
    if (masterDb > MASTER_EPS && masterBuilt && masterGain && limiter) {
      tail.connect(masterGain);
      masterGain.connect(limiter);
      limiter.connect(ctx.destination);
      if (analyser) limiter.connect(analyser);
    } else {
      tail.connect(ctx.destination);
      if (analyser) tail.connect(analyser);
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
    ensureMaster();
    rewire();
    applyMaster();
    console.log('[Viz] web-граф подключён' + (analyser ? ', реальный FFT' : '') +
      (masterDb > MASTER_EPS ? ', подъём ' + masterDb.toFixed(1) + ' dB' : ''));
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

export default {
  attachAudio, resume, hasAnalyser, setTrack, bands, mode, pushNativeBands,
  context, setEqChain, setMasterGain, masterGainDb,
};