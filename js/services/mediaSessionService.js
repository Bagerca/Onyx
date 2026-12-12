/* ============================================================
ONYX · Системный медиа-плеер: уведомление, локскрин, Quick Settings.
Один слой поверх web MediaSession и нативного плагина.
· Метаданные + обложка, состояние play/pause, позиция (полоса перемотки).
· Кнопки: play/pause/next/prev/seekto/stop — из системы в приложение.
· Подписи методов у разных версий плагина отличаются: probing
  вариантов с запоминанием рабочего. Ни один вызов не роняет плеер.
· POST_NOTIFICATIONS (Android 13+) через LocalNotifications.
Сервис не пишет в Store и никогда не блокирует воспроизведение.
============================================================ */
// TODO: Future Enhancement — выбор устройства вывода (route picker) в шторке
// TODO: Future Enhancement — очередь в системном плеере (setQueue / browse tree)
import store from '../store.js';
import { isNative, capPlugin, clamp } from '../utils/helpers.js';

const POSITION_TICK_MS = 1000;
const ACTIONS = ['play', 'pause', 'nexttrack', 'previoustrack', 'seekto', 'stop'];

let handlers = {};
let meta = { title: '', artist: '', album: '', artwork: '' };
let sentPlaying = null, sentPos = -1, sentDur = -1, lastTick = 0;
let metaVariant = -1, stateVariant = -1, posVariant = -1, actionVariant = -1;
let wired = false, eventsBound = false;
let permAsked = false, permGranted = null;
let lastEvent = { action: '', ts: 0 };

/* Вызов метода плагина с перебором подписей. Кэшированный вариант
пробуется первым; если он перестал работать — снова перебираем. */
async function invoke(method, variants, cached = -1) {
  const MS = capPlugin('MediaSession');
  if (!MS || typeof MS[method] !== 'function') return -1;
  const all = variants.map((_, i) => i);
  const order = cached >= 0 ? [cached, ...all.filter(i => i !== cached)] : all;
  for (const i of order) {
    try {
      const r = MS[method](...variants[i]);
      if (r && typeof r.then === 'function') await r;
      return i;
    } catch (e) {
      if (i === cached) console.warn(`[Media] ${method}: кэшированный вариант не сработал`, e && e.message);
    }
  }
  return -1;
}

/* ---------- Web-сессия (браузер / WebView) ---------- */
function webMetadata() {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: meta.title || 'Onyx',
      artist: meta.artist || '',
      album: meta.album || '',
      artwork: meta.artwork ? [{ src: meta.artwork, sizes: '300x300', type: 'image/jpeg' }] : []
    });
  } catch (e) { console.warn('[Media] web metadata', e && e.message); }
}

/* ---------- Диспетчер команд из системы ---------- */
function dispatch(action, detail = {}) {
  const a = String(action || '').toLowerCase();
  if (!a) return;
  const now = Date.now();
  if (a === lastEvent.action && now - lastEvent.ts < 300) return; // анти-дубль от нескольких listeners
  lastEvent = { action: a, ts: now };
  const p = store.get().player;
  try {
    if (a === 'play') { if (!p.playing) handlers.toggle?.(); }
    else if (a === 'pause') { if (p.playing) handlers.toggle?.(); }
    else if (a === 'playpause' || a === 'toggleplaypause') handlers.toggle?.();
    else if (a === 'nexttrack' || a === 'next') handlers.next?.();
    else if (a === 'previoustrack' || a === 'prev' || a === 'previous') handlers.prev?.();
    else if (a === 'stop') handlers.stop?.();
    else if (a === 'seekto' || a === 'seek') {
      const v = Number(detail.seekTime ?? detail.position ?? detail.time);
      if (Number.isFinite(v)) handlers.seek?.(v);
    } else if (a === 'seekbackward') handlers.seek?.(Math.max(0, p.position - (Number(detail.seekOffset) || 10)));
    else if (a === 'seekforward') handlers.seek?.(p.position + (Number(detail.seekOffset) || 10));
  } catch (e) { console.warn('[Media] dispatch', a, e && e.message); }
}

async function bindNativeActions() {
  if (!isNative()) return;
  const MS = capPlugin('MediaSession');
  if (!MS) { console.warn('[Media] плагин MediaSession недоступен — системные кнопки не подключены'); return; }
  if (typeof MS.setActionHandler === 'function') {
    let ok = 0;
    for (const action of ACTIONS) {
      const handler = detail => dispatch(action, detail || {});
      const used = await invoke('setActionHandler', [[action, handler], [{ action }, handler], [{ action, handler }]], actionVariant);
      if (used >= 0) { actionVariant = used; ok++; }
    }
    console.log(`[Media] обработчики кнопок: ${ok}/${ACTIONS.length}${actionVariant >= 0 ? `, вариант ${actionVariant}` : ''}`);
  }
  if (!eventsBound && typeof MS.addListener === 'function') {
    eventsBound = true;
    for (const ev of ['action', 'mediaAction', 'actionPerformed']) {
      try { MS.addListener(ev, e => dispatch(e && (e.action || e.type || e.name), e || {})); } catch {}
    }
  }
}

export function init(h = {}) {
  handlers = h;
  if (wired) return;
  wired = true;
  if ('mediaSession' in navigator) {
    const map = {
      play: () => dispatch('play'), pause: () => dispatch('pause'),
      previoustrack: () => dispatch('previoustrack'), nexttrack: () => dispatch('nexttrack'),
      stop: () => dispatch('stop'),
      seekto: e => dispatch('seekto', e || {}),
      seekbackward: e => dispatch('seekbackward', e || {}),
      seekforward: e => dispatch('seekforward', e || {})
    };
    for (const [a, fn] of Object.entries(map)) { try { navigator.mediaSession.setActionHandler(a, fn); } catch {} }
  }
  bindNativeActions().catch(e => console.warn('[Media] bind', e && e.message));
  console.log('[Media] системный медиа-плеер инициализирован');
}

/* ---------- Метаданные трека ---------- */
export async function setTrack(track, artwork = '') {
  meta = {
    title: (track && track.title) || '',
    artist: (track && track.artist) || '',
    album: (track && track.album) || '',
    artwork: artwork || ''
  };
  sentPos = -1; sentDur = -1; lastTick = 0;
  webMetadata();
  const art = meta.artwork;
  const used = await invoke('setMetadata', [
    [{ title: meta.title, artist: meta.artist, album: meta.album, artwork: art ? [{ src: art, sizes: '300x300', type: 'image/jpeg' }] : [] }],
    [{ title: meta.title, artist: meta.artist, album: meta.album, artwork: art }],
    [{ title: meta.title, artist: meta.artist, album: meta.album, artworkUrl: art }]
  ], metaVariant);
  metaVariant = used;
  const p = store.get().player;
  setPlaying(p.playing, true);
  setPosition(p.position, p.duration, true);
}

/* ---------- Состояние ---------- */
export async function setPlaying(playing, force = false) {
  if (!force && sentPlaying === playing) return;
  sentPlaying = playing;
  if ('mediaSession' in navigator) { try { navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'; } catch {} }
  stateVariant = await invoke('setPlaybackState', [
    [{ playbackState: playing ? 'playing' : 'paused' }],
    [{ isPlaying: !!playing }]
  ], stateVariant);
  const p = store.get().player;
  setPosition(p.position, p.duration, true);
}

/* ---------- Позиция: система сама дорисовывает прогресс между апдейтами ---------- */
export function setPosition(position, duration, force = false) {
  const dur = Number(duration) || 0;
  const pos = clamp(Number(position) || 0, 0, dur || 0);
  const now = Date.now();
  if (!force) {
    if (now - lastTick < POSITION_TICK_MS) return;
    if (dur === sentDur && Math.abs(pos - sentPos) < 0.4) return;
  }
  lastTick = now; sentPos = pos; sentDur = dur;
  if (dur <= 0) return;
  if ('mediaSession' in navigator && typeof navigator.mediaSession.setPositionState === 'function') {
    try { navigator.mediaSession.setPositionState({ duration: dur, position: pos, playbackRate: 1 }); } catch {}
  }
  invoke('setPositionState', [
    [{ duration: dur, position: pos, playbackRate: 1 }],
    [{ duration: dur, position: pos }]
  ], posVariant).then(v => { posVariant = v; }).catch(() => {});
}

export async function clear() {
  meta = { title: '', artist: '', album: '', artwork: '' };
  sentPlaying = null; sentPos = -1; sentDur = -1; lastTick = 0;
  if ('mediaSession' in navigator) {
    try { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; } catch {}
  }
  await invoke('setPlaybackState', [[{ playbackState: 'none' }], [{ isPlaying: false }]], -1);
}

/* ---------- POST_NOTIFICATIONS (Android 13+) ---------- */
export async function ensurePermission({ force = false } = {}) {
  if (!isNative()) return true;
  const LN = capPlugin('LocalNotifications');
  if (!LN) { console.warn('[Media] LocalNotifications недоступен — разрешение на уведомления не запросить'); return false; }
  try {
    if (typeof LN.checkPermissions === 'function') {
      const st = await LN.checkPermissions();
      if (st && st.display === 'granted') { permGranted = true; return true; }
    }
    if (permAsked && !force) return !!permGranted;
    if (typeof LN.requestPermissions !== 'function') return false;
    permAsked = true;
    const res = await LN.requestPermissions();
    permGranted = !!(res && res.display === 'granted');
    console.log('[Media] POST_NOTIFICATIONS:', res && res.display);
    return permGranted;
  } catch (e) { console.warn('[Media] permission', e && e.message); return false; }
}

export function permissionGranted() { return permGranted; }

export default { init, setTrack, setPlaying, setPosition, clear, ensurePermission, permissionGranted };