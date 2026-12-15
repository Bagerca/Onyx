// js/views/player/adapter.js
/* ============================================================
   ONYX · Адаптер команд плеера.
   Экран не знает, как именно называется метод в components/player.js:
   адаптер пробует известные имена и, если ни одного нет, честно
   откатывается на запись в Store (единственный источник правды).
   Это изолирует экран от переименований в аудио-компоненте.
   ============================================================ */
import player from '../../components/player.js';
import store from '../../store.js';

export const state = () => (store.get().player || {});
export const trackOf = id => (id ? store.findTrack(id) : null) || null;

function call(names, ...args) {
  for (const n of names) {
    const fn = player && player[n];
    if (typeof fn === 'function') {
      try { return { ok: true, value: fn.apply(player, args) }; }
      catch (e) { console.warn('[PlayerScreen] команда ' + n + ' упала:', e && e.message); }
    }
  }
  return { ok: false };
}

function patchStore(patch) {
  for (const n of ['setPlayer', 'patchPlayer']) {
    if (typeof store[n] === 'function') {
      try { store[n](patch); return true; }
      catch (e) { console.warn('[PlayerScreen] ' + n, e && e.message); }
    }
  }
  console.warn('[PlayerScreen] Store не принимает патч плеера', patch);
  return false;
}

export function toggle() {
  const r = call(['toggle', 'togglePlay', 'playPause', 'togglePlayback']);
  if (r.ok) return;
  if (state().playing) call(['pause']);
  else call(['play', 'resume']);
}

export function next() {
  const r = call(['next', 'nextTrack', 'playNext', 'skipNext']);
  if (!r.ok) console.warn('[PlayerScreen] next недоступен');
}

export function prev() {
  const r = call(['prev', 'previous', 'prevTrack', 'playPrev', 'skipPrev']);
  if (!r.ok) console.warn('[PlayerScreen] prev недоступен');
}

export function seek(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const r = call(['seek', 'seekTo'], s);
  if (!r.ok) patchStore({ position: s });
}

export function playTrack(id) {
  if (!id) return;
  const r = call(['playTrack'], id, { autoplay: true });
  if (!r.ok) patchStore({ currentId: id, position: 0, playing: false });
}

export function setVolume(v) {
  const vol = Math.min(1, Math.max(0, Number(v) || 0));
  const r = call(['setVolume'], vol);
  if (!r.ok) patchStore({ volume: vol, muted: false });
}

export function toggleMute() {
  const r = call(['toggleMute', 'muteToggle']);
  if (!r.ok) patchStore({ muted: !state().muted });
}

export function toggleShuffle() {
  const r = call(['toggleShuffle', 'setShuffle']);
  if (!r.ok) patchStore({ shuffle: !state().shuffle });
}

export function cycleRepeat() {
  const r = call(['cycleRepeat', 'toggleRepeat']);
  if (!r.ok) {
    const cur = state().repeat;
    const mode = cur === 'off' || !cur ? 'all' : (cur === 'all' ? 'one' : 'off');
    patchStore({ repeat: mode });
  }
}

export function clearQueue() {
  const r = call(['clearQueue']);
  if (!r.ok) patchStore({ queue: [] });
}

/* TODO: Future Enhancement — gapless/crossfade команды нативного
   движка (Media3) прокинуть сюда же, экран менять не придётся. */