// js/services/trackColorService.js
/* ============================================================
ONYX · Цвета треков для адаптивной темы — ФАСАД + ПОЛИТИКА.
ИЗМЕНЕНО (рефакторинг, партия B): файл держал персист, RAM-индекс,
вычисление доминанты, публичный API и bulk в одном месте. Теперь:
colors/sidecar.js   byPath + файл ⊕ kv (debounce/dirty/withLock/
                    одноразовый warning), loadAll/merge/валидация
colors/bulk.js      массовый подбор (перф-капы, отмена, persist)
Здесь остались: индекс byId, ленивая инициализация и подписка на
library, computeAuto (доминанта обложки), публичный API и remap
при переименовании, stats/reset, событие 'onyx:trackcolor'.
КОНТРАКТ ЗАМОРОЖЕН: путь импорта прежний, named-экспорты и
default-объект 1:1 (COLORS_FILE включительно) — потребители
(colorZone, playerView, colorsCard, storageSection) не правятся.
Правила прежние:
· источник правды — onyx-colors.json в КОРНЕ музыкальной папки,
  ключ = относительный путь (переживает рескан и смену mtime);
· manual — вечный, смена обложки его не трогает;
· auto — инвалидируется по coverKey, ленивый пересчёт;
· в Store цвета НЕ живут (5000 патчей убили бы виртуальные списки);
· init() идемпотентен и ленив — app.js не меняется.
ВНИМАНИЕ: replaceTrackId по-прежнему ждёт хука из fileService.rename
(B-fix, отдельное одобрение) — в этой партии поведение не менялось.
============================================================ */
import store from '../store.js';
import fileService from './fileService.js';
import tagService from './tagService.js';
import { dominantColor } from '../utils/backdrop.js';
import { parseColor } from '../utils/color.js';
import { normalizeHex, rgbToHex } from '../utils/accentPalette.js';
import { audit } from '../utils/audit.js';
import {
  COLORS_FILE, sourceSig,
  getEntry, hasEntry, putEntry, deleteEntry, counts,
  loadAll, persistNow, schedulePersist,
  cancelPending, resetWarn, clearAll, clearKv,
} from './colors/sidecar.js';
import { createColorBulk } from './colors/bulk.js';

/* Публичный контракт персиста — реэкспорт 1:1. */
export { COLORS_FILE, persistNow };

/* RAM: id → путь (индекс из Store). Карту путей владеет sidecar. */
const byId = new Map();
const pending = new Map();      // id → Promise ленивого авто-расчёта (дедуп)
let loading = null, loaded = false, wired = false;
let lastSourceSig = 'none';

function emit(id) {
  try { window.dispatchEvent(new CustomEvent('onyx:trackcolor', { detail: { id: id || null } })); }
  catch (_) { /* noop */ }
}

function reindex() {
  byId.clear();
  for (const tr of store.get().library.tracks) byId.set(tr.id, tr.path);
}

function entryOf(track) {
  if (!track) return null;
  const path = byId.get(track.id) || track.path;
  return getEntry(path);
}

function setEntry(track, { hex, src, coverKey }) {
  const path = track.path || byId.get(track.id);
  if (!path || !hex) return;
  putEntry(path, {
    hex, src,
    coverKey: coverKey || null,
    mtime: track.mtime || 0,
    updatedAt: Date.now(),
  });
  byId.set(track.id, path);
  schedulePersist();
}

function removeEntry(track) {
  const path = byId.get(track.id) || track.path;
  if (!path || !hasEntry(path)) return;
  deleteEntry(path);
  schedulePersist();
}

/* ---------- инициализация (ленивая, идемпотентная) ---------- */
export function init() {
  if (loading) return loading;
  loading = (async () => {
    try {
      await fileService.ready();
      lastSourceSig = sourceSig(store.get().library.source);
      await loadAll();
      reindex();
      if (!wired) {
        wired = true;
        store.subscribe(['library'], onLibrary, s => [s.library.tracks, s.library.source]);
      }
      loaded = true;
      console.log('[TrackColor] готов:', counts().total, 'цветов (' + stats().manual + ' ручных)');
      emit(null);
    } catch (e) {
      console.warn('[TrackColor] init:', e && e.message);
      loaded = true;
    }
  })();
  return loading;
}

function onLibrary() {
  const sig = sourceSig(store.get().library.source);
  if (sig === lastSourceSig) { reindex(); return; }
  lastSourceSig = sig;
  /* Смена источника: старую папку писать уже нельзя — гасим debounce. */
  const hadDirty = cancelPending();
  if (hadDirty) console.warn('[TrackColor] источник сменился до записи — отложенные цвета останутся в kv');
  resetWarn();
  console.log('[TrackColor] источник сменился — перечитываю цвета');
  loadAll()
    .then(() => { reindex(); emit(null); })
    .catch(e => console.warn('[TrackColor] reload:', e && e.message));
}

/* ---------- чтение ---------- */
/** Синхронный кэш (мгновенная покраска без flash). null — нет/не загружено. */
export function getColor(track) {
  const e = entryOf(track);
  return e ? e.hex : null;
}

export function sourceOf(track) {
  const e = entryOf(track);
  return e ? e.src : null;
}

/** Ленивый авто-расчёт доминанты. Никогда не бросает. */
async function computeAuto(track) {
  try {
    let url = null;
    try { url = await tagService.ensureCover(track); }
    catch (e) { console.warn('[TrackColor] обложка:', track.name, e && e.message); }
    const fresh = store.findTrack(track.id) || track;
    if (!url) {
      /* Обложку удалили — устаревший auto-цвет не должен переживать. */
      const e = entryOf(fresh);
      if (e && e.src === 'auto' && e.coverKey !== (fresh.coverKey || null)) removeEntry(fresh);
      return null;
    }
    const css = await dominantColor(url);
    if (!css) return null; // монохром/пусто — честный нейтральный
    const hex = rgbToHex(parseColor(css));
    if (!hex) return null;
    setEntry(fresh, { hex, src: 'auto', coverKey: fresh.coverKey || null });
    return hex;
  } catch (e) {
    console.warn('[TrackColor] auto:', track && track.name, e && e.message);
    return null;
  }
}

/**
* Главный вход для UI: manual сразу, auto — из кэша или лениво.
* @returns {Promise<string|null>} '#RRGGBB' | null (нейтральный)
*/
export async function ensureColor(track) {
  if (!track || !track.id) return null;
  await init();
  const fresh = store.findTrack(track.id) || track;
  const e = entryOf(fresh);
  if (e && e.src === 'manual') return e.hex;
  if (e && e.src === 'auto' && e.coverKey && e.coverKey === fresh.coverKey) return e.hex;
  const shared = pending.get(fresh.id);
  if (shared) return shared;
  const job = computeAuto(fresh).finally(() => { if (pending.get(fresh.id) === job) pending.delete(fresh.id); });
  pending.set(fresh.id, job);
  return job;
}

/* ---------- мутации ---------- */
/** Ручной цвет (редактор/пипетка). Коммит сразу, аудиофайл не трогается. */
export async function setManual(track, hexInput) {
  await init();
  const hex = normalizeHex(hexInput);
  if (!track || !track.id || !hex) return null;
  const fresh = store.findTrack(track.id) || track;
  setEntry(fresh, { hex, src: 'manual', coverKey: fresh.coverKey || null });
  emit(fresh.id);
  audit('color.manual', { id: fresh.id, hex });
  console.log('[TrackColor] ручной цвет:', fresh.name, hex);
  return hex;
}

/** Явный авто-подбор из обложки (кнопка редактора): перезаписывает и manual. */
export async function autoColor(track) {
  if (!track || !track.id) return null;
  await init();
  const fresh = store.findTrack(track.id) || track;
  const hex = await computeAuto(fresh);
  emit(fresh.id);
  if (hex) console.log('[TrackColor] авто из обложки:', fresh.name, hex);
  return hex;
}

/** Сброс ручного → ленивый авто (или нейтраль, если обложки нет). */
export async function clearToAuto(track) {
  if (!track || !track.id) return null;
  await init();
  const fresh = store.findTrack(track.id) || track;
  removeEntry(fresh);
  emit(fresh.id);
  return ensureColor(fresh);
}

/**
* Перенос при переименовании файла (хук fileService.rename — B-fix).
* Синхронный RAM-remap + отложенная запись JSON.
*/
export function replaceTrackId(oldId, newId, oldPath, newPath) {
  if (!oldId || !newId || oldId === newId) return;
  const fromPath = oldPath || byId.get(oldId);
  const entry = getEntry(fromPath);
  byId.delete(oldId);
  if (newPath) byId.set(newId, newPath);
  if (entry && newPath && newPath !== fromPath) {
    deleteEntry(fromPath);
    putEntry(newPath, { ...entry, updatedAt: Date.now() });
    schedulePersist();
  }
  emit(newId);
  console.log('[TrackColor] перенос цвета:', oldId, '→', newId);
}

/* ---------- массовый подбор (colors/bulk.js) ---------- */
const bulk = createColorBulk({
  ensureReady: () => init(),
  entryOf,
  computeAuto,
  emit,
  persistNow,
});

/**
* @param {{onProgress?:Function,isCancelled?:Function}} hooks
* @returns {{ok,total,done,colored,painted,skipped,kept,cancelled,ms}}
*/
export function bulkAuto(hooks = {}) { return bulk.run(hooks); }

/* ---------- прочее ---------- */
export function stats() {
  const c = counts();
  return { total: c.total, manual: c.manual, auto: c.auto, loaded, file: COLORS_FILE };
}

/** Сброс библиотеки (настройки): чистим RAM+kv. Файл в папке — данные пользователя, НЕ трогаем. */
export async function reset() {
  clearAll();
  byId.clear();
  pending.clear();
  await clearKv();
  emit(null);
  console.log('[TrackColor] кэш цветов сброшен (файл в папке сохранён)');
}

console.log('[TrackColor] фасад собран: sidecar/bulk + индекс/API');

// TODO: Future Enhancement — облачная синхронизация палитры и
// ручные цвета альбомов/артистов поверх того же сайдкар-контракта.
export default {
  init, getColor, sourceOf, ensureColor, setManual, autoColor, clearToAuto,
  replaceTrackId, bulkAuto, persistNow, stats, reset, COLORS_FILE,
};