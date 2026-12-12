/* ============================================================
ONYX · Постоянная громкость: выравнивание громкости между треками.
Анализ: средняя энергия (RMS → dBFS) по первым ~768 КБ файла,
кэш в IndexedDB (db.loudness, LRU). Файлы >25 МБ пропускаются.
Применение: effective = userVolume × gain, gain ∈ [0.25, 1] —
только ослабление громких, без клиппинга. Работает на ОБОИХ
движках (HTML5 и NativeAudio) через engine.volume().
Сервис не знает про UI: отдаёт числа и уведомляет о готовности.
============================================================ */
// TODO: Future Enhancement — GainNode-буст с лимитером для web (усиление тихих треков)
// TODO: Future Enhancement — чтение ReplayGain-тегов (TXXX) вместо собственного анализа
// TODO: Future Enhancement — честный LUFS (EBU R128) вместо RMS-приближения
import db from '../utils/db.js';
import fileService from './fileService.js';
import { clamp } from '../utils/helpers.js';

const SLICE_BYTES = 768 * 1024;
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const MIN_GAIN = 0.25;                       // −12 dB: глубже не ослабляем
const MEM_CAP = 300;

export const TARGET_KEYS = ['quiet', 'normal', 'loud'];
const TARGET_DB = { quiet: -20, normal: -16, loud: -13 };   // целевая средняя энергия, dBFS

const mem = new Map();       // id → { id, db: number|null }
const pending = new Map();   // id → Promise (защита от параллельного анализа)
const listeners = new Set();

function emit(id) {
  for (const fn of listeners) {
    try { fn(id); } catch (e) { console.warn('[Norm] listener', e); }
  }
}

/* Подписка «анализ трека готов». Возвращает отписку. */
export function onGain(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/* Синхронный gain из кэша. Неизвестен/не анализируем → 1 (без изменений). */
export function gainFor(id, targetKey = 'normal') {
  const rec = mem.get(id);
  if (!rec || rec.db == null) return 1;
  const target = TARGET_DB[targetKey] ?? TARGET_DB.normal;
  const gain = Math.pow(10, (target - rec.db) / 20);
  return clamp(gain, MIN_GAIN, 1);
}

/* RMS → dBFS по началу файла. null = трек не анализируем. */
async function analyze(track) {
  if (track.size && track.size > MAX_SOURCE_BYTES) {
    console.log('[Norm] файл крупный, анализ пропущен:', track.name);
    return null;
  }
  const bytes = await fileService.readBytes(track);
  if (!bytes || !bytes.length) return null;
  const part = bytes.subarray(0, Math.min(bytes.length, SLICE_BYTES));
  const ab = part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength);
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

/* Прогрев кэша для трека. Идемпотентен, ошибки не бросает наружу.
Отрицательный результат (db: null) тоже кэшируется — битый файл
не декодируется повторно при каждом воспроизведении. */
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

/* Сброс in-memory кэша (при сбросе библиотеки). */
export function reset() {
  mem.clear();
  console.log('[Norm] кэш громкости сброшен');
}

export default { warm, gainFor, onGain, reset, TARGET_KEYS };