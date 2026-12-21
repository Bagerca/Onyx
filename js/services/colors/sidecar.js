// js/services/colors/sidecar.js
/* ============================================================
ONYX · Сайдкар цветов треков — персист (файл ⊕ kv) + RAM byPath.
Выделено из services/trackColorService.js (рефакторинг, партия B):
файл смешивал персист, RAM-индекс, вычисление доминанты, публичный
API и bulk-операцию. Здесь ТОЛЬКО носитель данных:
· byPath (путь → запись) — единственный владелец карты;
· serialize/validEntry/mergeColors/loadAll — загрузка файл ⊕ kv
  (побеждает более свежая запись по updatedAt, kv принимается
  только для ТЕКУЩЕГО источника);
· schedulePersist (debounce 1200 мс) / persistNow (withLock,
  kv всегда, файл best-effort, одноразовый warning-тост);
· cancelPending/resetWarn — смена источника (фасад гасит
  отложенную запись СТАРОЙ папки до loadAll);
· clearAll/clearKv — сброс библиотеки (файл в папке НЕ трогаем).
ИНВАРИАНТЫ ПЕРЕЕЗДА:
· форматы JSON/kv-снимка БАЙТ-СОВМЕСТИМЫ (app/version/updatedAt/
  colors; ключ = относительный путь) — никаких миграций;
· debounce/dirty/fileWarned — синглтон этого модуля (как и был);
· логи '[TrackColor]' и audit('color.fileCorrupt') дословно
  прежние (grep-совместимость);
· зависимости однонаправленные: db/store/fileService/locks/
  accentPalette — обратных импортов нет, циклов нет.
ИЗМЕНЕНО (партия U1b-3): локальная строка sourceSig заменена
ОБЩИМ utils/sourceSig.js (идентичная копия жила в
artistMergeService). Формат сигнатуры kind:name / 'none' НЕ
менялся — от него зависят kv-зеркала. Публичный реэкспорт
sourceSig сохранён: trackColorService импортирует его отсюда.
Потребитель: фасад trackColorService.js (индекс byId, computeAuto,
публичный API и bulk живут там/рядом).
============================================================ */
import db from '../../utils/db.js';
import store from '../../store.js';
import fileService from '../fileService.js';
import { normalizeHex } from '../../utils/accentPalette.js';
import { withLock } from '../../utils/locks.js';
import { audit } from '../../utils/audit.js';
import { toast } from '../../components/modal.js';
import { t } from '../../utils/strings.js';
import { sourceSig } from '../../utils/sourceSig.js';

export const COLORS_FILE = 'onyx-colors.json';
const KV_KEY = 'trackColors';
const SCHEMA_VERSION = 1;
const PERSIST_DEBOUNCE_MS = 1200;
const LOCK_KEY = 'onyx:colors-sidecar';
/* RAM: путь → запись. Индекс id → путь владеет фасад. */
const byPath = new Map();
let dirty = false, persistTimer = 0;
let fileWarned = false;         // одноразовый тост «файл не записан»
/* Публичный контракт прежний: sourceSig реэкспортируется отсюда. */
export { sourceSig };

/* ---------- доступ к карте (внутренний контракт фасада) ---------- */
export function getEntry(path) { return path ? (byPath.get(path) || null) : null; }
export function hasEntry(path) { return !!path && byPath.has(path); }
export function putEntry(path, entry) { if (path && entry) byPath.set(path, entry); }
export function deleteEntry(path) { if (path) byPath.delete(path); }
export function counts() {
  let manual = 0;
  for (const e of byPath.values()) if (e.src === 'manual') manual++;
  return { total: byPath.size, manual, auto: byPath.size - manual };
}
function serialize() {
  const colors = {};
  for (const [path, e] of byPath) {
    colors[path] = { hex: e.hex, src: e.src, coverKey: e.coverKey || null, mtime: e.mtime || 0, updatedAt: e.updatedAt || 0 };
  }
  return { app: 'onyx', version: SCHEMA_VERSION, updatedAt: Date.now(), colors };
}
/* ---------- персист: kv всегда, файл — best effort ---------- */
export function schedulePersist() {
  dirty = true;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = 0;
    persistNow().catch(e => console.warn('[TrackColor] persist:', e && e.message));
  }, PERSIST_DEBOUNCE_MS);
}
export async function persistNow() {
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = 0; }
  if (!dirty) return;
  dirty = false;
  const snapshot = serialize();
  const src = store.get().library.source;
  await withLock(LOCK_KEY, async () => {
    /* kv — всегда: цвета переживают перезапуск даже без папки. */
    try {
      await db.kv.set(KV_KEY, { source: src ? { kind: src.kind, name: src.name } : null, updatedAt: snapshot.updatedAt, colors: snapshot.colors });
    } catch (e) { console.warn('[TrackColor] kv persist:', e && e.message); }
    /* Файл в папке — источник правды, отказ не ломает UI. */
    try {
      await fileService.writeFolderText(COLORS_FILE, JSON.stringify(snapshot));
      fileWarned = false;
      console.log('[TrackColor] JSON сохранён:', Object.keys(snapshot.colors).length, 'записей');
    } catch (e) {
      console.warn('[TrackColor] JSON в папку не записан:', e && (e.code || e.message));
      if (!fileWarned) { fileWarned = true; toast(t('trackColor.fileWarn'), 'warning', 6000); }
    }
  });
}
/* ---------- загрузка: файл ⊕ kv (побеждает более свежая запись) ---------- */
function validEntry(e) {
  if (!e || typeof e !== 'object') return null;
  const hex = normalizeHex(e.hex);
  if (!hex) return null;
  const src = e.src === 'manual' ? 'manual' : 'auto';
  return { hex, src, coverKey: typeof e.coverKey === 'string' ? e.coverKey : null, mtime: Number(e.mtime) || 0, updatedAt: Number(e.updatedAt) || 0 };
}
function mergeColors(colors) {
  if (!colors || typeof colors !== 'object') return 0;
  let n = 0;
  for (const [path, raw] of Object.entries(colors)) {
    const e = validEntry(raw);
    if (!e || !path) continue;
    const cur = byPath.get(path);
    if (!cur || (e.updatedAt || 0) >= (cur.updatedAt || 0)) { byPath.set(path, e); n++; }
  }
  return n;
}
export async function loadAll() {
  byPath.clear();
  /* kv-зеркало принимаем только для ТЕКУЩЕГО источника. */
  let kvColors = null;
  try {
    const rec = await db.kv.get(KV_KEY);
    const cur = sourceSig(store.get().library.source);
    if (rec && rec.colors && sourceSig(rec.source) === cur) kvColors = rec.colors;
  } catch (e) { console.warn('[TrackColor] kv load:', e && e.message); }
  let fileColors = null, fileBroken = false;
  try {
    const text = await fileService.readFolderText(COLORS_FILE);
    if (text) {
      try {
        const parsed = JSON.parse(text);
        if (parsed && parsed.app === 'onyx' && parsed.colors && typeof parsed.colors === 'object') fileColors = parsed.colors;
        else fileBroken = true;
      } catch (_) { fileBroken = true; }
    }
  } catch (e) { console.warn('[TrackColor] чтение JSON:', e && e.message); }
  if (fileBroken) {
    console.warn('[TrackColor] JSON повреждён — восстанавливаю из kv/чистого листа');
    audit('color.fileCorrupt', {});
  }
  mergeColors(kvColors);
  mergeColors(fileColors);
  /* Само-лечение: kv знал больше, чем файл (или файл битый) — перепишем. */
  if (kvColors && (fileBroken || !fileColors)) schedulePersist();
}
/* ---------- смена источника / сброс (зовёт фасад) ---------- */
/** Гасит отложенную запись. true — были несохранённые изменения. */
export function cancelPending() {
  const wasDirty = dirty;
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = 0; }
  dirty = false;
  return wasDirty;
}
export function resetWarn() { fileWarned = false; }
/** Сброс библиотеки: RAM + таймер. kv чистит clearKv, файл НЕ трогаем. */
export function clearAll() {
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = 0; }
  dirty = false;
  byPath.clear();
}
export async function clearKv() {
  try { await db.kv.set(KV_KEY, null); }
  catch (e) { console.warn('[TrackColor] reset kv:', e && e.message); }
}
// TODO: Future Enhancement — общий сайдкар-движок для colors+artists
// (оба снимочные, по updatedAt) — отдельным одобрением, не здесь.
export default {
  COLORS_FILE, sourceSig,
  getEntry, hasEntry, putEntry, deleteEntry, counts,
  loadAll, persistNow, schedulePersist,
  cancelPending, resetWarn, clearAll, clearKv,
};