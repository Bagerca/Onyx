// js/services/normalizationService.js
/* ============================================================
ONYX · Постоянная громкость.
Читаем голову файла (768 КБ); если она не декодируется (m4a с
moov в конце) — decodeProbe один раз дочитывает файл целиком.
Раньше такой трек навсегда оставался без нормализации.
Кэш инвалидируется по mtime: после перезаписи файла уровень
пересчитывается, а не берётся устаревший.
Вызывается плеером лишь при включённой настройке.
ИЗМЕНЕНО (общий кэш декода): тяжёлое чтение+декод+RMS уехали в
audio/analysisCache.js — там один AudioBuffer на версию трека
для Norm И Viz одновременно (раньше каждый декодировал сам,
в логе было два «читаю целиком» на один m4a). Формула RMS не
менялась: числа dBFS идентичны прежним. Здесь только кэш уровня,
гейн и подписки — поведение 1:1.
============================================================ */
import db from '../utils/db.js';
import { analyzeTrack } from './audio/analysisCache.js';
import { clamp } from '../utils/helpers.js';
const MIN_GAIN = 0.25;
const MEM_CAP = 300;
export const TARGET_KEYS = ['quiet', 'normal', 'loud'];
const TARGET_DB = { quiet: -20, normal: -16, loud: -13 };
const mem = new Map();
const pending = new Map();
const listeners = new Set();
function emit(id) {
for (const fn of listeners) {
try { fn(id); } catch (e) { console.warn('[Norm] listener', e); }
}
}
export function onGain(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function gainFor(id, targetKey = 'normal') {
const rec = mem.get(id);
if (!rec || rec.db == null) return 1;
const target = TARGET_DB[targetKey] ?? TARGET_DB.normal;
return clamp(Math.pow(10, (target - rec.db) / 20), MIN_GAIN, 1);
}
async function analyze(track) {
/* Общий анализ: если Viz уже считает этот трек — ждём ту же работу. */
const res = await analyzeTrack(track, { consumer: 'Norm' });
if (!res || res.dbfs == null) return null;
console.log(`[Norm] «${track.title}»: ${res.dbfs.toFixed(1)} dBFS (${res.source === 'full' ? 'весь файл' : 'голова'})`);
return res.dbfs;
}
function stale(rec, track) {
if (!rec) return true;
return !!(rec.mtime && track.mtime && rec.mtime !== track.mtime);
}
export async function warm(track) {
if (!track) return null;
const id = track.id;
const hit = mem.get(id);
if (hit && !stale(hit, track)) return hit;
if (pending.has(id)) return pending.get(id);
const job = (async () => {
let rec = null;
try { rec = await db.loudness.get(id); } catch (e) { console.warn('[Norm] loudness.get', e); }
if (stale(rec, track)) {
try {
const dbfs = await analyze(track);
rec = { id, db: dbfs, mtime: track.mtime || 0 };
await db.loudness.put(rec);
if (dbfs == null) console.log('[Norm] не анализируем:', track.name);
} catch (e) {
console.warn('[Norm] анализ не удался:', track.name, e && e.message);
rec = { id, db: null, mtime: track.mtime || 0 };
try { await db.loudness.put(rec); } catch (_) { /* noop */ }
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
export function reset() {
mem.clear();
console.log('[Norm] кэш громкости сброшен');
}
export default { warm, gainFor, onGain, reset, TARGET_KEYS }; 