/* ============================================================
ONYX · Системный медиа-плеер, web-слой.
В APK шторкой/локскрином владеет нативная Media3-сессия
(OnyxPlayer) — здесь остаётся только navigator.mediaSession
для браузера и запрос POST_NOTIFICATIONS через OnyxPlayer.
@capgo-плагин и probing подписей удалены за ненадобностью.
Сервис не пишет в Store и никогда не блокирует воспроизведение.
============================================================ */
// TODO: Future Enhancement — очередь в системном плеере (browse tree Media3)
import store from '../store.js';
import { isNative, capPlugin, clamp } from '../utils/helpers.js';

const POSITION_TICK_MS = 1000;

let handlers = {};
let meta = { title: '', artist: '', album: '', artwork: '' };
let sentPlaying = null, sentPos = -1, sentDur = -1, lastTick = 0;
let wired = false;
let permAsked = false, permGranted = null;
let lastEvent = { action: '', ts: 0 };

/* ---------- Диспетчер команд из системы ---------- */
function dispatch(action, detail = {}) {
  const a = String(action || '').toLowerCase();
  if (!a) return;
  const now = Date.now();
  if (a === lastEvent.action && now - lastEvent.ts < 300) return;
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
    }
    else if (a === 'seekbackward') handlers.seek?.(Math.max(0, p.position - (Number(detail.seekOffset) || 10)));
    else if (a === 'seekforward') handlers.seek?.(p.position + (Number(detail.seekOffset) || 10));
  } catch (e) { console.warn('[Media] dispatch', a, e && e.message); }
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
  if (isNative() && capPlugin('OnyxPlayer')) {
    console.log('[Media] нативная Media3-сессия активна — системные кнопки обслуживает OnyxPlayer');
  } else {
    console.log('[Media] web mediaSession инициализирован');
  }
}

/* ---------- Метаданные трека (web) ---------- */
export async function setTrack(track, artwork = '') {
  meta = {
    title: (track && track.title) || '',
    artist: (track && track.artist) || '',
    album: (track && track.album) || '',
    artwork: artwork || ''
  };
  sentPos = -1; sentDur = -1; lastTick = 0;
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: meta.title || 'Onyx',
      artist: meta.artist || '',
      album: meta.album || '',
      artwork: meta.artwork ? [{ src: meta.artwork, sizes: '300x300', type: 'image/jpeg' }] : []
    });
  } catch (e) { console.warn('[Media] web metadata', e && e.message); }
  const p = store.get().player;
  setPlaying(p.playing, true);
  setPosition(p.position, p.duration, true);
}

/* ---------- Состояние ---------- */
export async function setPlaying(playing, force = false) {
  if (!force && sentPlaying === playing) return;
  sentPlaying = playing;
  if ('mediaSession' in navigator) { try { navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'; } catch {} }
  const p = store.get().player;
  setPosition(p.position, p.duration, true);
}

/* ---------- Позиция: система сама дорисовывает прогресс ---------- */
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
}

export async function clear() {
  meta = { title: '', artist: '', album: '', artwork: '' };
  sentPlaying = null; sentPos = -1; sentDur = -1; lastTick = 0;
  if ('mediaSession' in navigator) {
    try { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; } catch {}
  }
}

/* ---------- POST_NOTIFICATIONS (Android 13+) через OnyxPlayer ---------- */
export async function ensurePermission({ force = false } = {}) {
  if (!isNative()) return true;
  const OP = capPlugin('OnyxPlayer');
  if (!OP || typeof OP.requestNotifications !== 'function') {
    console.warn('[Media] OnyxPlayer недоступен — разрешение уведомлений не запросить');
    return false;
  }
  if (permAsked && !force) return !!permGranted;
  permAsked = true;
  try {
    const r = await OP.requestNotifications();
    permGranted = !!(r && r.granted);
    console.log('[Media] POST_NOTIFICATIONS:', permGranted);
    return permGranted;
  } catch (e) { console.warn('[Media] permission', e && e.message); return false; }
}

export function permissionGranted() { return permGranted; }

export default { init, setTrack, setPlaying, setPosition, clear, ensurePermission, permissionGranted };