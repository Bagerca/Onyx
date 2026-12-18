// js/services/audio/analysisCache.js
/* ============================================================
ONYX · ОБЩИЙ тяжёлый анализ трека (нормализация + профиль спектра).
ПРОБЛЕМА (видна в логе): normalizationService и visualizerService
независимо звали decodeForAnalysis для одного и того же файла:
  [Norm] moov за пределами головы — читаю целиком: …m4a
  [Viz]  moov за пределами головы — читаю целиком: …m4a
Цена на трек: 2 чтения головы, 2 чтения всего файла, 2 декода и
ДВА AudioBuffer одновременно (4 мин stereo 44.1k ≈ 80 МБ каждый).
РЕШЕНИЕ:
· ключ версии id:mtime:size — после перезаписи файла анализ новый;
· ДЕДУП in-flight: один Promise на ключ, Norm и Viz ждут одну работу;
· один decodeProbe.decodeForAnalysis → ДВА отдельных прохода по
  ОДНОМУ буферу. Формулы перенесены из сервисов ДОСЛОВНО; петли НЕ
  объединяются: у Norm глобальный шаг 4, у Viz шаг 4 внутри окна —
  при hop не кратном 4 наборы сэмплов разные, числа разошлись бы;
· AudioBuffer НЕ переживает функцию: наружу уходят только числа
  (dbfs / env[64] / tilt / dur). Пик памяти — один буфер вместо двух;
· RAM-хендофф: cap 8 + TTL 30 с — потребитель, пришедший позже,
  берёт готовые числа без повторного декода;
· НИКОГДА не бросает: отказ / слишком крупный файл / не-декодируется
  → все поля null (Norm кладёт db:null и не повторяет попытки,
  Viz честно уходит на сигнатуру).
Диагностика: window.__ONYX_ANALYSIS__.stats() — сколько было
реальных работ и сколько переиспользований.
============================================================ */
import { decodeForAnalysis } from './decodeProbe.js';
import { clamp } from '../../utils/helpers.js';

const ENV_N = 64;            // размер огибающей (как в visualizerService)
const RAM_CAP = 8;           // хендофф крошечный: это числа, не буферы
const RAM_TTL_MS = 30000;

const ram = new Map();       // key → { rec, at }
const pending = new Map();   // key → Promise<rec>
const consumers = new Map(); // key → Set имён (для лога «кто ждал»)
let jobs = 0, reused = 0;

function keyOf(track) {
  return `${track.id}:${track.mtime || 0}:${track.size || 0}`;
}

function sweep() {
  const now = Date.now();
  for (const [k, hit] of ram) {
    if (now - hit.at > RAM_TTL_MS) ram.delete(k);
  }
}

function remember(key, rec) {
  ram.set(key, { rec, at: Date.now() });
  while (ram.size > RAM_CAP) ram.delete(ram.keys().next().value);
}

function mark(key, name) {
  let set = consumers.get(key);
  if (!set) { set = new Set(); consumers.set(key, set); }
  set.add(name || 'Audio');
}

/* ---------- метрики (перенесены 1:1 из сервисов) ---------- */

/** RMS по каналу 0 с шагом 4 → dBFS. Формула normalizationService. */
function measureDbfs(data) {
  let sum = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) { const v = data[i]; sum += v * v; n++; }
  const rms = Math.sqrt(sum / Math.max(1, n));
  if (!(rms > 0)) return null;
  return clamp(20 * Math.log10(rms), -60, 0);
}

/** Огибающая ENV_N окон + zero-crossing → tilt. Формулы visualizerService. */
function measureProfile(data) {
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
  return { env: norm, tilt };
}

function emptyRec(track, key) {
  return { key, id: track.id, mtime: track.mtime || 0, dbfs: null, env: null, tilt: null, dur: 0, source: 'none' };
}

/* ---------- одна работа на версию трека ---------- */
async function run(track, key) {
  const t0 = performance.now();
  let rec = null;
  try {
    const res = await decodeForAnalysis(track, { label: 'Analysis' });
    if (res && res.buffer) {
      let buf = res.buffer;
      let data = buf.getChannelData(0);
      /* Два прохода по одному буферу — числа идентичны прежним. */
      const dbfs = measureDbfs(data);
      const prof = measureProfile(data);
      rec = {
        key,
        id: track.id,
        mtime: track.mtime || 0,
        dbfs,
        env: prof.env,
        tilt: prof.tilt,
        dur: buf.duration || 0,
        source: res.source === 'full' ? 'full' : 'head',
      };
      /* Буфер не переживает функцию: в кэше только числа. */
      data = null;
      buf = null;
    }
  } catch (e) {
    console.warn('[Analysis] анализ не удался:', track.name, e && e.message);
  }
  if (!rec) rec = emptyRec(track, key);
  jobs++;
  remember(key, rec);
  const who = [...(consumers.get(key) || ['Audio'])].join('+');
  consumers.delete(key);
  const ms = Math.round(performance.now() - t0);
  if (rec.dbfs == null && !rec.env) {
    console.log(`[Analysis] не проанализировано · потребители: ${who} · ${ms} мс:`, track.name);
  } else {
    console.log(`[Analysis] декод один на версию · потребители: ${who} · source=${rec.source} · ${ms} мс:`, track.name);
  }
  return rec;
}

/**
 * Общий анализ трека. Никогда не бросает.
 * @param {Object} track
 * @param {{consumer?:string}} opts имя потребителя (для лога)
 * @returns {Promise<{dbfs:number|null, env:number[]|null, tilt:number|null, dur:number, source:string}|null>}
 */
export async function analyzeTrack(track, { consumer = 'Audio' } = {}) {
  if (!track || !track.id) return null;
  const key = keyOf(track);
  sweep();
  const hit = ram.get(key);
  if (hit) { reused++; return hit.rec; }
  mark(key, consumer);
  const shared = pending.get(key);
  if (shared) { reused++; return shared; }
  const job = run(track, key).finally(() => {
    if (pending.get(key) === job) pending.delete(key);
  });
  pending.set(key, job);
  return job;
}

export function stats() {
  return { ram: ram.size, pending: pending.size, jobs, reused, cap: RAM_CAP, ttlMs: RAM_TTL_MS };
}

/** Сброс RAM-хендоффа (незавершённые работы доедут и лягут заново). */
export function reset() {
  ram.clear();
  console.log('[Analysis] RAM-хендофф сброшен');
}

try { window.__ONYX_ANALYSIS__ = { stats, reset }; } catch (_) { /* noop */ }

// TODO: Future Enhancement — OfflineAudioContext + downsampling и
// общий кэш пиков для триммера поверх того же ключа версии.
export default { analyzeTrack, stats, reset };