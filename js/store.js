// js/store.js
/* ============================================================
ONYX · Единый Store. Pub/Sub с батчингом через rAF.
ОПТИМИЗАЦИЯ:
· subscribe(keys, fn, selector) — подписка с селектором.
· Позиция воспроизведения идёт по отдельному каналу.
· Индекс треков Map → findTrack за O(1).
· patchTracks / touchLibrary — тихое накопление патчей.
replaceTrack(oldId, next) — атомарная замена трека при
переименовании файла: библиотека, индекс, очередь и currentId
переносятся на новый id одним уведомлением.
ui.colMode (альбомы/исполнители) + сортировка профилей.
Сиды перемешивания (ui.sortSeed / colSortSeed / artistSortSeed):
«Вперемешку» — детерминированная перестановка, сид меняется
ТОЛЬКО по явному тапу пользователя.
НОВОЕ: ui.queuePick = {active, ids} — режим массового выбора
треков для очереди. Писатель один: services/queueSelection.js;
читатели: строки списков (renderRow), панель выбора и вьюхи
(подписка на ui с селектором). В персист не попадает — режим
живёт только в текущей сессии.
ПРЕЕМСТВЕННОСТЬ id. replaceTrack — единственная точка,
где id трека реально меняется (через неё идут редактор, триммер
и массовая нормализация). Здесь же oldId → newId запоминается в
utils/trackLineage.js: записи истории браузера править нельзя,
поэтому устаревший маршрут #/track/:id доводится до живого трека
на этапе резолва (utils/resolveTrack.js). Без этого Back после
переименования показывал пустой экран вместо страницы трека.
ОСНОВНАЯ ТЕМА — Onyx Adaptive (id из themes.js). Резолв темы
живёт в инлайн-бутстрапе index.html (до первой покраски) и
публикуется в window.__ONYX_BOOT_THEME__; Store его читает.
settings.themeChosen — признак ЯВНОГО выбора пользователя.
============================================================ */
import { debounce } from './utils/helpers.js';
import perf from './utils/perf.js';
import { ADAPTIVE_THEME_ID } from './themes.js';
import { rememberRename } from './utils/trackLineage.js';

const LS_SETTINGS = 'onyx.settings', LS_RESUME = 'onyx.resume';
function loadLS(key, fallback) { try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; } }

const savedSettings = loadLS(LS_SETTINGS, {});

/* Результат до-покрасочного резолва (index.html). Единственный
   источник правила «прежний дефолт → адаптивная». */
const bootTheme = (typeof window !== 'undefined' && window.__ONYX_BOOT_THEME__) || null;
const startTheme = (bootTheme && bootTheme.theme) || savedSettings.theme || ADAPTIVE_THEME_ID;
if (bootTheme && bootTheme.migrated) {
  console.log('[Store] тема по умолчанию →', startTheme, '(прежний дефолт не был выбран явно)');
}

const state = {
  settings: {
    theme: ADAPTIVE_THEME_ID, mode: 'system', density: 'auto', language: 'ru',
    volume: 0.85, resume: true, keepQueue: true,
    normalize: false, normalizeTarget: 'normal',
    spectrum: true,
    themeChosen: false,
    ...savedSettings,
    /* Тема — ПОСЛЕ spread: решение бутстрапа важнее снимка. */
    theme: startTheme
  },
  library: { tracks: [], source: null, scan: { status: 'idle', total: 0, done: 0, error: null } },
  collections: [],
  player: { currentId: null, queue: [], playing: false, position: 0, duration: 0, volume: savedSettings.volume ?? 0.85, muted: false, repeat: 'off', shuffle: false },
  equalizer: { enabled: false, preset: 'flat', bands: [0, 0, 0, 0, 0], bass: 0, mode: 'off', info: null },
  ui: {
    search: '', sort: 'title', sortDir: 'asc', sortSeed: 0,
    colMode: 'albums',
    colSearch: '', colSort: 'created', colSortDir: 'desc', colSortSeed: 0,
    artistSort: 'tracks', artistSortDir: 'desc', artistSortSeed: 0,
    healthFilter: 'issues', healthSearch: '', healthSort: 'issues', healthSortDir: 'desc',
    /* Режим массового выбора треков для очереди (queueSelection). */
    queuePick: { active: false, ids: [] }
  }
};

/* --- Индекс треков: O(1) доступ --- */
let trackIndex = new Map();
function reindex() {
  trackIndex = new Map();
  for (const t of state.library.tracks) trackIndex.set(t.id, t);
}

const listeners = new Set();
const posListeners = new Set();
let notifyQueued = false, posQueued = false;

function sameArr(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function scheduleNotify() {
  if (notifyQueued) return;
  notifyQueued = true;
  requestAnimationFrame(() => {
    notifyQueued = false;
    perf.countNotify();
    for (const l of listeners) {
      if (!l.keys.some(k => l.last[k] !== state[k])) continue;
      l.keys.forEach(k => { l.last[k] = state[k]; });
      if (l.sel) {
        let next;
        try { next = l.sel(state); } catch (e) { console.error('[Store] selector', e); continue; }
        if (sameArr(next, l.lastSel)) continue;
        l.lastSel = next;
      }
      try { l.fn(state); } catch (e) { console.error('[Store] ошибка подписчика', e); }
    }
  });
}

function schedulePos() {
  if (posQueued || !posListeners.size) return;
  posQueued = true;
  requestAnimationFrame(() => {
    posQueued = false;
    const p = state.player;
    for (const fn of posListeners) { try { fn(p); } catch (e) { console.error('[Store] position sub', e); } }
  });
}

export function subscribe(keys, fn, selector = null) {
  const l = { keys, fn, sel: selector, last: {}, lastSel: null };
  keys.forEach(k => { l.last[k] = state[k]; });
  if (selector) { try { l.lastSel = selector(state); } catch { l.lastSel = null; } }
  listeners.add(l);
  return () => listeners.delete(l);
}

/* Канал позиции: только прогресс/время, без перерисовки экранов. */
export function subscribePosition(fn) {
  posListeners.add(fn);
  return () => posListeners.delete(fn);
}

export function get() { return state; }
export function set(slice, patch) { state[slice] = { ...state[slice], ...patch }; scheduleNotify(); }

const persistSettings = debounce(() => { try { localStorage.setItem(LS_SETTINGS, JSON.stringify(state.settings)); } catch (e) { console.warn('[Store] settings persist', e); } }, 250);

export function setSettings(patch) { set('settings', patch); persistSettings(); }
export function setUi(patch) { set('ui', patch); }

export function setTracks(tracks, source) {
  state.library = { ...state.library, tracks, source: source !== undefined ? source : state.library.source };
  reindex();
  scheduleNotify();
}

function merge(patches) {
  const map = new Map(patches.map(p => [p.id, p]));
  state.library = {
    ...state.library,
    tracks: state.library.tracks.map(t => map.has(t.id) ? { ...t, ...map.get(t.id) } : t)
  };
  reindex();
}

export function upsertTracks(patches) {
  if (!patches || !patches.length) return;
  merge(patches);
  scheduleNotify();
}

/* Тихое накопление: без notify. Flush — touchLibrary(). */
export function patchTracks(patches) {
  if (!patches || !patches.length) return;
  merge(patches);
}

export function touchLibrary() {
  state.library = { ...state.library };
  scheduleNotify();
}

/* Замена трека с новым id (переименование файла): библиотека + очередь.
   Здесь же фиксируется преемственность id для устаревших маршрутов. */
export function replaceTrack(oldId, next) {
  if (!next || !next.id) return;
  let found = false;
  const tracks = state.library.tracks.map(t => {
    if (t.id === oldId) { found = true; return next; }
    return t;
  });
  if (!found) return;
  state.library = { ...state.library, tracks };
  reindex();

  const p = state.player;
  const queue = (p.queue || []).map(id => id === oldId ? next.id : id);
  const currentId = p.currentId === oldId ? next.id : p.currentId;
  state.player = { ...state.player, queue, currentId };

  /* Историю браузера править нельзя — запоминаем преемника, чтобы
     устаревший #/track/:id (Back после rename) резолвился в этот трек. */
  if (oldId !== next.id) {
    try { rememberRename(oldId, next.id); }
    catch (e) { console.warn('[Store] преемственность id:', e && e.message); }
  }

  scheduleNotify();
  schedulePos();
}

export function setScan(patch) { set('library', { scan: { ...state.library.scan, ...patch } }); }

export function setPlayer(patch) {
  const keys = Object.keys(patch);
  const posOnly = keys.length > 0 && keys.every(k => k === 'position' || k === 'duration');
  state.player = { ...state.player, ...patch };
  if (posOnly) schedulePos();
  else { scheduleNotify(); schedulePos(); }
}

export function setPosition(position, duration) {
  const patch = { position };
  if (duration > 0) patch.duration = duration;
  setPlayer(patch);
}

export function setEqualizer(patch) { set('equalizer', patch); }
export function findTrack(id) { return trackIndex.get(id) || null; }

export function setCollections(list) { state.collections = list.slice(); scheduleNotify(); }
export function upsertCollection(col) {
  const i = state.collections.findIndex(c => c.id === col.id);
  const next = state.collections.slice();
  if (i >= 0) next[i] = col; else next.push(col);
  state.collections = next; scheduleNotify();
}
export function removeCollection(id) { state.collections = state.collections.filter(c => c.id !== id); scheduleNotify(); }
export function findCollection(id) { return state.collections.find(c => c.id === id) || null; }

export function persistResume(snapshot) { try { localStorage.setItem(LS_RESUME, JSON.stringify(snapshot)); } catch (e) { console.warn('[Store] resume persist', e); } }
export function loadResume() { return loadLS(LS_RESUME, null); }

export default {
  get, set, subscribe, subscribePosition, setSettings, setUi, setTracks,
  upsertTracks, patchTracks, touchLibrary, replaceTrack, setScan, setPlayer, setPosition,
  setEqualizer, findTrack, setCollections, upsertCollection, removeCollection,
  findCollection, persistResume, loadResume
};