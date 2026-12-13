/* ============================================================
ONYX · Единый Store. Pub/Sub с батчингом через rAF.
Направление сортировки живёт рядом с ключом сортировки.
Нормализация громкости: normalize + normalizeTarget в settings.
Новое: slice equalizer (нативный DSP / web-fallback) + spectrum.
В Store персистится только ПОЛЬЗОВАТЕЛЬСКАЯ громкость —
effective (с учётом gain) нигде не сохраняется.
============================================================ */
import { debounce } from './utils/helpers.js';

const LS_SETTINGS = 'onyx.settings', LS_RESUME = 'onyx.resume';

function loadLS(key, fallback) { try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; } }

const savedSettings = loadLS(LS_SETTINGS, {});

const state = {
  settings: {
    theme: 'onyx-green', mode: 'system', density: 'auto', language: 'ru',
    volume: 0.85, resume: true, keepQueue: true,
    normalize: false, normalizeTarget: 'normal',
    spectrum: true,
    ...savedSettings
  },
  library: { tracks: [], source: null, scan: { status: 'idle', total: 0, done: 0, error: null } },
  collections: [],
  player: { currentId: null, queue: [], playing: false, position: 0, duration: 0, volume: savedSettings.volume ?? 0.85, muted: false, repeat: 'off', shuffle: false },
  equalizer: { enabled: false, preset: 'flat', bands: [0, 0, 0, 0, 0], bass: 0, mode: 'off', info: null },
  ui: {
    search: '', sort: 'title', sortDir: 'asc',
    colSearch: '', colSort: 'created', colSortDir: 'desc',
    healthFilter: 'issues', healthSearch: '', healthSort: 'issues', healthSortDir: 'desc'
  }
};

const listeners = new Set();
let notifyQueued = false;

function scheduleNotify() {
  if (notifyQueued) return;
  notifyQueued = true;
  requestAnimationFrame(() => {
    notifyQueued = false;
    for (const l of listeners) {
      if (l.keys.some(k => l.last[k] !== state[k])) {
        l.keys.forEach(k => { l.last[k] = state[k]; });
        try { l.fn(state); } catch (e) { console.error('[Store] ошибка подписчика', e); }
      }
    }
  });
}

export function subscribe(keys, fn) {
  const l = { keys, fn, last: {} };
  keys.forEach(k => { l.last[k] = state[k]; });
  listeners.add(l);
  return () => listeners.delete(l);
}

export function get() { return state; }
export function set(slice, patch) { state[slice] = { ...state[slice], ...patch }; scheduleNotify(); }

const persistSettings = debounce(() => { try { localStorage.setItem(LS_SETTINGS, JSON.stringify(state.settings)); } catch (e) { console.warn('[Store] settings persist', e); } }, 250);

export function setSettings(patch) { set('settings', patch); persistSettings(); }
export function setUi(patch) { set('ui', patch); }
export function setTracks(tracks, source) { set('library', { tracks, source }); }

export function upsertTracks(patches) {
  if (!patches || !patches.length) return;
  const map = new Map(patches.map(p => [p.id, p]));
  set('library', { tracks: state.library.tracks.map(t => map.has(t.id) ? { ...t, ...map.get(t.id) } : t) });
}

export function setScan(patch) { set('library', { scan: { ...state.library.scan, ...patch } }); }
export function setPlayer(patch) { set('player', patch); }
export function setEqualizer(patch) { set('equalizer', patch); }
export function findTrack(id) { return state.library.tracks.find(t => t.id === id) || null; }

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

export default { get, set, subscribe, setSettings, setUi, setTracks, upsertTracks, setScan, setPlayer, setEqualizer, findTrack, setCollections, upsertCollection, removeCollection, findCollection, persistResume, loadResume };