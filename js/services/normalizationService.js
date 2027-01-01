// js/services/normalizationService.js
/* ============================================================
ONYX · Постоянная громкость — ПОЛИТИКА GAIN (уровни A+B+C).
ИЗМЕНЕНО (B): метрика — integrated LUFS (BS.1770-4) по ВСЕМУ
файлу + band-limited true-peak, вместо RMS головы. Цели теперь
в LUFS: quiet −18 / normal −14 / loud −11 (референс Spotify/YT
≈ −14). Запись несёт algo: старые dBFS-записи (algo 1) считаются
устаревшими и пересчитываются лениво или массовым анализом —
смешения шкал не бывает.

ИЗМЕНЕНО (C): тихие треки ПОДНИМАЮТСЯ. Gain > 1 ограничивается
пиками: gain · peak ≤ PEAK_CEIL (0.89 ≈ −1 dBTP, запас на
band-limited пик), жёсткий потолок MAX_GAIN = +12 dB. Остаток
берёт на себя лимитер: в APK — системный LoudnessEnhancer,
в браузере — GainNode + DynamicsCompressor в графе визуализатора.
Разделение усиления делает player/volume.js: часть ≤1 уходит в
engine.volume, часть >1 — в engine.loudness(dB).

СОХРАНЕНО (A): prime (быстрый подъём уровня из IndexedDB без
декода), ready (ожидание с бюджетом 120 мс — звук не задерживается),
prefetch-совместимый warm, onGain, describe/stats/analyzedCount.

Правила: кэш инвалидируется по mtime и algo; отказ анализа
кэшируется (lufs:null), чтобы не сканировать битый файл на каждом
открытии; в Store уровни НЕ живут.
============================================================ */
import db from '../utils/db.js';
import { scanLoudness } from './audio/loudnessScan.js';
import { clamp } from '../utils/helpers.js';
import { createLoudnessBulk } from './loudness/bulk.js';

/** Версия измерителя. 2 = BS.1770-4 whole-file (1 = legacy dBFS). */
export const LOUDNESS_ALGO = 2;

const MIN_GAIN = 0.25;         // −12 dB
const MAX_GAIN = 4;            // +12 dB
const PEAK_CEIL = 0.89;        // −1 dBTP: запас на band-limited пик
const MEM_CAP = 300;
const READY_BUDGET_MS = 120;

export const TARGET_KEYS = ['quiet', 'normal', 'loud'];
/** Цели в LUFS. Единый источник — ридаут настроек берёт отсюда. */
export const TARGET_LUFS = { quiet: -18, normal: -14, loud: -11 };

const mem = new Map();        // id → запись уровня
const pending = new Map();    // id → Promise анализа
const priming = new Map();    // id → Promise чтения кэша
const listeners = new Set();

let hits = 0, misses = 0, primes = 0, waits = 0, timeouts = 0, boosted = 0;

function emit(id) {
  for (const fn of listeners) {
    try { fn(id); } catch (e) { console.warn('[Norm] listener', e); }
  }
}

export function onGain(fn) { listeners.add(fn); return () => listeners.delete(fn); }

function remember(id, rec) {
  mem.set(id, rec);
  while (mem.size > MEM_CAP) mem.delete(mem.keys().next().value);
}

/** Устарела ли запись: другая версия измерителя или другой файл. */
function stale(rec, track) {
  if (!rec) return true;
  if ((Number(rec.algo) || 1) < LOUDNESS_ALGO) return true;
  const known = Number(track && track.mtime) || 0;
  if (!known) return false;                 // судить нечем — доверяем кэшу
  return (Number(rec.mtime) || 0) !== known;
}

function desiredOf(rec, targetKey) {
  const target = TARGET_LUFS[targetKey] ?? TARGET_LUFS.normal;
  return Math.pow(10, (target - rec.lufs) / 20);
}

function gainOf(rec, targetKey) {
  if (!rec || rec.lufs == null) return 1;
  let g = desiredOf(rec, targetKey);
  if (g > 1) {
    /* Подъём разрешён ровно настолько, насколько позволяют пики. */
    const peak = Number(rec.peak) > 0 ? Number(rec.peak) : 1;
    g = Math.min(g, PEAK_CEIL / peak, MAX_GAIN);
    if (g > 1.001) boosted++;
  }
  return clamp(g, MIN_GAIN, MAX_GAIN);
}

/** Синхронный gain из RAM (горячий путь applyVolume). */
export function gainFor(id, targetKey = 'normal') {
  const rec = mem.get(id);
  if (!rec || rec.lufs == null) { misses++; return 1; }
  hits++;
  return gainOf(rec, targetKey);
}

/** Состояние уровня для UI: измерен ли, gain, цель, ограничение. */
export function describe(id, targetKey = 'normal') {
  const rec = mem.get(id) || null;
  const known = !!(rec && rec.lufs != null);
  const gain = gainOf(rec, targetKey);
  const desired = known ? desiredOf(rec, targetKey) : 1;
  const peak = known && Number(rec.peak) > 0 ? Number(rec.peak) : null;
  return {
    known,
    lufs: known ? rec.lufs : null,
    peak,
    peakDb: peak ? 20 * Math.log10(peak) : null,
    gain,
    target: TARGET_LUFS[targetKey] ?? TARGET_LUFS.normal,
    limited: known && desired > gain + 0.01,
    pending: pending.has(id) || priming.has(id),
  };
}

/** БЫСТРЫЙ слой: уровень из IndexedDB в RAM, БЕЗ декода. */
export function prime(track) {
  if (!track || !track.id) return Promise.resolve(null);
  const id = track.id;
  const hit = mem.get(id);
  if (hit && !stale(hit, track)) return Promise.resolve(hit);
  const shared = priming.get(id);
  if (shared) return shared;
  const job = (async () => {
    let rec = null;
    try { rec = await db.loudness.get(id); }
    catch (e) { console.warn('[Norm] loudness.get', e && e.message); }
    if (!rec || stale(rec, track)) return null;
    remember(id, rec);
    primes++;
    emit(id);
    return rec;
  })().finally(() => { if (priming.get(id) === job) priming.delete(id); });
  priming.set(id, job);
  return job;
}

/** Уровень ДО старта воспроизведения, с бюджетом ожидания. */
export async function ready(track, { timeoutMs = READY_BUDGET_MS } = {}) {
  if (!track || !track.id) return null;
  const id = track.id;
  const hit = mem.get(id);
  if (hit && !stale(hit, track)) return hit;
  const primed = await prime(track);
  if (primed) return primed;
  waits++;
  let timer = 0;
  try {
    const rec = await Promise.race([
      warm(track),
      new Promise(resolve => {
        timer = setTimeout(() => resolve(null), Math.max(0, Number(timeoutMs) || 0));
      }),
    ]);
    if (!rec) {
      timeouts++;
      console.log('[Norm] бюджет ожидания истёк — старт без gain, уровень доедет фоном:', track.name);
    }
    return rec || mem.get(id) || null;
  } catch (e) {
    console.warn('[Norm] ready:', track && track.name, e && e.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Полный прогрев: кэш → whole-file анализ → запись. */
export async function warm(track) {
  if (!track || !track.id) return null;
  const id = track.id;
  const hit = mem.get(id);
  if (hit && !stale(hit, track)) return hit;
  if (pending.has(id)) return pending.get(id);
  const job = (async () => {
    let rec = null;
    try { rec = await db.loudness.get(id); }
    catch (e) { console.warn('[Norm] loudness.get', e && e.message); }
    if (stale(rec, track)) {
      let res = null;
      try { res = await scanLoudness(track, { label: 'Norm' }); }
      catch (e) { console.warn('[Norm] анализ не удался:', track.name, e && e.message); }
      rec = {
        id,
        lufs: res && res.lufs != null ? res.lufs : null,
        peak: res && res.truePeak != null ? res.truePeak : null,
        peakKind: (res && res.peakKind) || null,
        algo: LOUDNESS_ALGO,
        mtime: track.mtime || 0,
        dur: (res && res.duration) || track.duration || 0,
      };
      try { await db.loudness.put(rec); } catch (e) { console.warn('[Norm] loudness.put', e && e.message); }
      if (rec.lufs == null) console.log('[Norm] не измеряем:', track.name);
    }
    remember(id, rec);
    emit(id);
    return rec;
  })();
  pending.set(id, job);
  try { return await job; } finally { pending.delete(id); }
}

/** Для массового анализа: 'fresh' | 'measured' | 'failed'. */
async function ensureMeasured(track, hooks = {}) {
  const hit = mem.get(track.id);
  if (hit && !stale(hit, track)) return hit.lufs != null ? 'fresh' : 'failed';
  const rec = await warm(track);
  return rec && rec.lufs != null ? 'measured' : 'failed';
}

const bulk = createLoudnessBulk({ ensureMeasured, emit });

/**
 * Массовый анализ громкости (фоновая очередь, отмена между треками).
 * @param {{onProgress?:Function,isCancelled?:Function}} hooks
 */
export function bulkAnalyze(hooks = {}) { return bulk.run(hooks); }

/** Сколько записей уровня лежит на диске (покрытие анализа). */
export async function analyzedCount() {
  try { return await db.loudness.count(); }
  catch (e) { console.warn('[Norm] loudness.count', e && e.message); return 0; }
}

export function stats() {
  return {
    ram: mem.size, cap: MEM_CAP, algo: LOUDNESS_ALGO,
    pending: pending.size, priming: priming.size,
    hits, misses, primes, waits, timeouts, boosted,
    minGain: MIN_GAIN, maxGain: MAX_GAIN, peakCeil: PEAK_CEIL,
    targets: { ...TARGET_LUFS },
  };
}

export function reset() {
  mem.clear();
  priming.clear();
  console.log('[Norm] кэш громкости сброшен');
}

try {
  window.__ONYX_NORM__ = {
    stats, analyzedCount, describe, reset,
    gain: (id, target) => gainFor(id, target),
    prime: id => prime({ id, mtime: 0 }),
    ready: (track, ms) => ready(track, { timeoutMs: ms }),
    bulk: hooks => bulkAnalyze(hooks),
  };
} catch (_) { /* noop */ }

// TODO: Future Enhancement — album-режим (общий gain пластинки) и
// сайдкар onyx-loudness.json для переноса между устройствами.
export default {
  warm, prime, ready, gainFor, describe, onGain, reset, stats, analyzedCount, bulkAnalyze,
  TARGET_KEYS, TARGET_LUFS, LOUDNESS_ALGO,
};