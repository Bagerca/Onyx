/* ============================================================
ONYX · Постоянная громкость.
ОПТИМИЗАЦИЯ: читаем ТОЛЬКО голову файла (768 КБ) вместо всего
файла до 25 МБ — раньше на каждый трек тянулся весь файл ради
первых 768 КБ. Вызывается плеером лишь при включённой настройке.
============================================================ */
import db from '../utils/db.js';
import fileService from './fileService.js';
import { clamp } from '../utils/helpers.js';

const SLICE_BYTES = 768 * 1024;
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const MIN_GAIN = 0.25;
const MEM_CAP = 300;
export const TARGET_KEYS = ['quiet', 'normal', 'loud'];
const TARGET_DB = { quiet: -20, normal: -16, loud: -13 };

const mem = new Map();
const pending = new Map();
const listeners = new Set();

function emit(id) { for (const fn of listeners) { try { fn(id); } catch (e) { console.warn('[Norm] listener', e); } } }
export function onGain(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function gainFor(id, targetKey = 'normal') {
  const rec = mem.get(id);
  if (!rec || rec.db == null) return 1;
  const target = TARGET_DB[targetKey] ?? TARGET_DB.normal;
  return clamp(Math.pow(10, (target - rec.db) / 20), MIN_GAIN, 1);
}

async function analyze(track) {
  if (track.size && track.size > MAX_SOURCE_BYTES) {
    console.log('[Norm] файл крупный, анализ пропущен:', track.name);
    return null;
  }
  const bytes = await fileService.readBytes(track, { head: SLICE_BYTES });
  if (!bytes || !bytes.length) return null;
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  const ctx = new AC();
  let buf;
  try { buf = await ctx.decodeAudioData(ab); }
  finally { try { await ctx.close(); } catch {} }
  const data = buf.getChannelData(0);
  let sum = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) { const v = data[i]; sum += v * v; n++; }
  const rms = Math.sqrt(sum / Math.max(1, n));
  if (!(rms > 0)) return null;
  return clamp(20 * Math.log10(rms), -60, 0);
}

export async function warm(track) {
  if (!track) return null;
  const id = track.id;
  if (mem.has(id)) return mem.get(id);
  if (pending.has(id)) return pending.get(id);
  const job = (async () => {
    let rec = null;
    try { rec = await db.loudness.get(id); } catch (e) { console.warn('[Norm] loudness.get', e); }
    if (!rec) {
      try {
        const dbfs = await analyze(track);
        rec = { id, db: dbfs };
        await db.loudness.put(rec);
        console.log(`[Norm] «${track.title}»: ${dbfs == null ? 'не анализируем' : dbfs.toFixed(1) + ' dBFS'}`);
      } catch (e) {
        console.warn('[Norm] анализ не удался:', track.name, e && e.message);
        rec = { id, db: null };
        try { await db.loudness.put(rec); } catch {}
      }
    }
    mem.set(id, rec);
    if (mem.size > MEM_CAP) mem.delete(mem.keys().next().value);
    emit(id);
    return rec;
  })();
  pending.set(id, job);
  try { return await job; } finally { pending.delete(id); }
}

export function reset() { mem.clear(); console.log('[Norm] кэш громкости сброшен'); }
export default { warm, gainFor, onGain, reset, TARGET_KEYS };