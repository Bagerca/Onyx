// js/services/audio/loudnessScan.js
/* ============================================================
ONYX · Whole-file скан громкости (I/O + декод + измерение).
ЗАЧЕМ ОТДЕЛЬНО ОТ decodeProbe: тот путь (голова 768 КБ, лимит
25 МБ, native-rate) обслуживает профиль спектра и остаётся
НЕТРОНУТЫМ. Громкости нужен весь трек, но не вся его частотная
полоса — поэтому декод идёт на ПОНИЖЕННОЙ частоте.

КАК ДЕРЖИМ ПАМЯТЬ ПЛОСКОЙ:
· OfflineAudioContext.decodeAudioData ресемплит к частоте
  контекста: 4 мин стерео на 12 кГц ≈ 23 МБ вместо ~85 МБ на 44.1;
· частота подбирается под длительность так, чтобы PCM не превысил
  MAX_PCM_BYTES (очень длинные миксы уходят на 8 кГц);
· измерение идёт чанками по 8192 сэмпла с уступкой кадра —
  главный поток дышит, отмена работает между чанками;
· буфер не переживает функцию: наружу только числа.

ОТКАЗЫ (все честные, никогда не бросаем):
· файл больше MAX_SOURCE_BYTES / длиннее допустимого PCM → null;
· OfflineAudioContext недоступен → fallback на AudioContext
  (native-rate, дороже по памяти, но метрика та же);
· битый файл / отозванные права / needRescan → null + warn.

ПИК: band-limited (см. loudness.js) — политика gain берёт запас.
============================================================ */
import fileService from '../fileService.js';
import { createLoudnessMeter } from './loudness.js';
import { sleep } from '../../utils/helpers.js';

const MAX_SOURCE_BYTES = 128 * 1024 * 1024;
const MAX_PCM_BYTES = 110 * 1024 * 1024;
const TARGET_RATE = 12000;
const MIN_RATE = 8000;      // нижняя граница OfflineAudioContext в Chromium
const CHUNK = 8192;

function exactBuffer(bytes) {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? bytes.buffer
    : bytes.slice().buffer;
}

/** Подбор частоты под длительность: память важнее полосы. */
function rateFor(duration) {
  const dur = Number(duration) || 0;
  if (!(dur > 0)) return TARGET_RATE;
  const maxRate = Math.floor(MAX_PCM_BYTES / (dur * 2 * 4));
  if (maxRate < MIN_RATE) return 0;               // слишком длинный трек
  return Math.max(MIN_RATE, Math.min(TARGET_RATE, maxRate));
}

async function decode(bytes, rate) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (OAC) {
    try {
      const oc = new OAC(2, 128, rate);
      const buf = await oc.decodeAudioData(exactBuffer(bytes));
      if (buf) return { buf, low: true };
    } catch (e) {
      console.warn('[Loudness] offline-декод не удался, пробую native-rate:', e && e.message);
    }
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  const ctx = new AC();
  try {
    const buf = await ctx.decodeAudioData(exactBuffer(bytes));
    return buf ? { buf, low: false } : null;
  } catch (e) {
    console.warn('[Loudness] декод не удался:', e && e.message);
    return null;
  } finally {
    try { await ctx.close(); } catch (_) { /* noop */ }
  }
}

/**
 * Измерить трек целиком. Никогда не бросает.
 * @param {Object} track
 * @param {{label?:string, isCancelled?:Function, onProgress?:Function}} o
 * @returns {Promise<{lufs,truePeak,samplePeak,peakKind,duration,rate,channels,ms}|null>}
 */
export async function scanLoudness(track, { label = 'Loudness', isCancelled = null, onProgress = null } = {}) {
  if (!track || !track.id) return null;
  const cancelled = typeof isCancelled === 'function' ? isCancelled : () => false;
  const report = typeof onProgress === 'function' ? onProgress : () => {};
  const t0 = performance.now();

  if (track.size && track.size > MAX_SOURCE_BYTES) {
    console.log(`[${label}] файл слишком большой для анализа (${Math.round(track.size / 1048576)} МБ):`, track.name);
    return null;
  }
  const rate = rateFor(track.duration);
  if (!rate) {
    console.log(`[${label}] трек слишком длинный для анализа в памяти:`, track.name);
    return null;
  }

  let bytes = null;
  try {
    bytes = await fileService.readBytes(track);
  } catch (e) {
    console.warn(`[${label}] файл не прочитан:`, track.name, e && (e.code || e.message));
    return null;
  }
  if (cancelled()) { bytes = null; return null; }
  if (!bytes || !bytes.length) { bytes = null; return null; }

  let decoded = null;
  try {
    decoded = await decode(bytes, rate);
  } finally {
    bytes = null;                       // сжатые байты больше не нужны
  }
  if (!decoded || !decoded.buf) return null;
  if (cancelled()) return null;

  let buf = decoded.buf;
  const ch = Math.max(1, buf.numberOfChannels || 1);
  const meter = createLoudnessMeter({ sampleRate: buf.sampleRate, channels: ch });
  const total = buf.length;
  const data = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));

  try {
    for (let off = 0; off < total; off += CHUNK) {
      if (cancelled()) { console.log(`[${label}] анализ отменён:`, track.name); return null; }
      const n = Math.min(CHUNK, total - off);
      const chunk = data.map(d => d.subarray(off, off + n));
      meter.push(chunk);
      report(Math.min(1, (off + n) / total));
      await sleep(0);                   // уступаем кадр: UI и плеер живут
    }
  } catch (e) {
    console.warn(`[${label}] измерение упало:`, track.name, e && e.message);
    return null;
  } finally {
    data.length = 0;
    buf = null;
    decoded = null;
  }

  const res = meter.finish();
  const ms = Math.round(performance.now() - t0);
  if (res.lufs == null) {
    console.log(`[${label}] уровень не измерен (${res.blocks} блоков), ${ms} мс:`, track.name);
    return null;
  }
  console.log(`[${label}] «${track.title || track.name}»: ${res.lufs.toFixed(1)} LUFS · пик ${(20 * Math.log10(res.truePeak || 1)).toFixed(1)} dBTP · ${res.gated}/${res.blocks} блоков · ${res.sampleRate} Гц · ${ms} мс`);
  return {
    lufs: res.lufs,
    truePeak: res.truePeak,
    samplePeak: res.samplePeak,
    peakKind: res.peakKind,
    duration: res.duration || track.duration || 0,
    rate: res.sampleRate,
    channels: res.channels,
    ms,
  };
}

// TODO: Future Enhancement — стриминговый декод чанками (Media Source)
// для треков длиннее получаса; сейчас они честно пропускаются.
export default { scanLoudness };