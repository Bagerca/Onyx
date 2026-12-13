/* ============================================================
ONYX · Плеер. Абстракция движка:
· onyx — локальный Kotlin-плагин OnyxPlayer (Media3/ExoPlayer):
  очередь/shuffle/repeat/автопереходы нативные, фон/шторка/локскрин
  через MediaSessionService, EQ/спектр — системные audiofx.
  JS синхронизируется событиями track/state/position/ended/error/fft.
· html5 — HTML5 Audio (браузер и fallback в WebView).
Нормализация громкости применяется здесь: effective = volume × gain.
Системный медиа-плеер (web) — services/mediaSessionService.js.
============================================================ */
// TODO: Future Enhancement — кроссфейд между треками (Media3 audio processors)
import store from '../store.js';
import fileService from '../services/fileService.js';
import tagService from '../services/tagService.js';
import visualizer from '../services/visualizerService.js';
import mediaSession from '../services/mediaSessionService.js';
import normalization from '../services/normalizationService.js';
import { isNative, capPlugin, clamp, debounce, blobToDataURL } from '../utils/helpers.js';
import { toast } from './modal.js';
import { t } from '../utils/strings.js';

const P = () => store.get().player;
const urlCache = new Map();
let pendingSeek = 0, lastTimeTick = 0;

/* ---------- HTML5 движок ---------- */
const audio = new Audio();
audio.preload = 'metadata';

const html5 = {
  name: 'html5',
  load(url) { audio.src = url; audio.load(); },
  play() { return audio.play(); },
  pause() { audio.pause(); },
  seek(sec) { audio.currentTime = sec; },
  volume(v) { audio.volume = v; },
  stop() { audio.pause(); audio.removeAttribute('src'); try { audio.load(); } catch {} }
};

audio.addEventListener('timeupdate', () => {
  const now = performance.now();
  if (now - lastTimeTick < 250) return;
  lastTimeTick = now;
  store.setPlayer({ position: audio.currentTime || 0 });
});
audio.addEventListener('loadedmetadata', () => {
  if (Number.isFinite(audio.duration)) store.setPlayer({ duration: audio.duration });
  if (pendingSeek > 0) { try { audio.currentTime = pendingSeek; } catch {} pendingSeek = 0; }
});
audio.addEventListener('play', () => { store.setPlayer({ playing: true }); visualizer.resume(); });
audio.addEventListener('pause', () => store.setPlayer({ playing: false }));
audio.addEventListener('ended', () => onEnded());
audio.addEventListener('error', () => {
  if (!audio.getAttribute('src')) return;
  console.error('[Player] ошибка загрузки', audio.src);
  toast(t('player.loadError'), 'error');
  store.setPlayer({ playing: false });
});

/* ---------- Onyx native движок (APK) ---------- */
function makeOnyx() {
  const OP = capPlugin('OnyxPlayer');
  if (!OP || typeof OP.setQueue !== 'function') return null;
  let notifAsked = false, vizAsked = false;
  const bind = (ev, fn) => { try { OP.addListener(ev, fn); } catch (e) { console.warn('[Player] listener ' + ev, e); } };

  bind('track', e => {
    const tr = store.findTrack(e.id);
    store.setPlayer({
      currentId: e.id,
      position: e.position || 0,
      duration: e.duration || (tr && tr.duration) || 0
    });
    if (tr) {
      visualizer.setTrack(tr).catch(() => {});
      normalization.warm(tr).then(() => applyVolume()).catch(() => {});
      publishTrack(tr);
    }
    console.log('[Player] ⏭ native track →', tr ? tr.title : e.id);
  });
  bind('state', e => store.setPlayer({ playing: !!e.playing }));
  bind('position', e => {
    const patch = { position: e.position || 0 };
    if (e.duration > 0) patch.duration = e.duration;
    store.setPlayer(patch);
  });
  bind('ended', () => { store.setPlayer({ playing: false }); console.log('[Player] очередь завершена (native)'); });
  bind('error', e => {
    console.error('[Player] native error', e && e.message);
    toast(t('player.loadError'), 'error');
    store.setPlayer({ playing: false });
  });
  bind('fft', e => { if (e && e.bands) visualizer.pushNativeBands(e.bands); });

  return {
    name: 'onyx',
    queueMode: true,
    async setQueue(tracks, index, position, autoplay) {
      await OP.setQueue({ tracks, index, position: position || 0, autoplay: !!autoplay, shuffle: P().shuffle, repeat: P().repeat });
    },
    async updateQueue(tracks) { try { await OP.updateQueue({ tracks }); } catch (e) { console.warn('[Player] updateQueue', e && e.message); } },
    async play() {
      // Разрешения — последовательно и НЕ блокируя звук
      if (!notifAsked) {
        notifAsked = true;
        OP.requestNotifications().catch(() => {}).then(() => {
          if (!vizAsked && store.get().settings.spectrum !== false) {
            vizAsked = true;
            OP.setVisualizer({ enabled: true }).catch(() => {});
          }
        });
      }
      await OP.play();
    },
    async pause() { await OP.pause(); },
    async seek(sec) { await OP.seekTo({ position: sec }); },
    async volume(v) { try { await OP.setVolume({ volume: v }); } catch {} },
    async next() { await OP.seekNext(); },
    async prev() { await OP.seekPrevious(); },
    async setShuffle(on) { try { await OP.setShuffle({ enabled: !!on }); } catch {} },
    async setRepeat(mode) { try { await OP.setRepeat({ mode }); } catch {} },
    async setArtwork(b64) { try { await OP.setArtwork({ base64: b64 }); } catch (e) { console.warn('[Player] artwork', e && e.message); } },
    async setVisualizer(on) { try { await OP.setVisualizer({ enabled: !!on }); } catch {} },
    async stop() { try { await OP.stop(); } catch {} }
  };
}

let engine = html5;

/* ---------- Контроллер ---------- */
async function getUrl(track) {
  if (urlCache.has(track.id)) return urlCache.get(track.id);
  const url = await fileService.playableUrl(track);
  urlCache.set(track.id, url);
  if (urlCache.size > 30) {
    for (const [id, u] of urlCache) {
      if (id !== P().currentId && u.startsWith('blob:')) { URL.revokeObjectURL(u); urlCache.delete(id); }
      if (urlCache.size <= 30) break;
    }
  }
  return url;
}

/* Сырой URI для нативного плеера: content:// или путь.
   convertFileSrc-URL — только для WebView, нативу он недоступен. */
function queuePayload(ids) {
  return ids.map(id => store.findTrack(id)).filter(Boolean).map(tr => ({
    id: tr.id,
    uri: tr.uri || tr.path || '',
    title: tr.title || tr.name || '',
    artist: tr.artist || '',
    album: tr.album || ''
  }));
}

function syncNativeQueue() {
  if (!engine.queueMode || !P().currentId) return;
  engine.updateQueue(queuePayload(P().queue));
}

/* effective-громкость: пользовательская × нормализационный gain */
function applyVolume() {
  const p = P(), s = store.get().settings;
  const gain = s.normalize ? normalization.gainFor(p.currentId, s.normalizeTarget) : 1;
  engine.volume(p.muted ? 0 : clamp(p.volume * gain, 0, 1));
}

/* Обложка + метаданные: web-сессия и нативное уведомление */
function publishTrack(track) {
  tagService.coverUrl(track)
    .then(async url => {
      mediaSession.setTrack(track, url || '');
      if (engine.queueMode && url) {
        try {
          const blob = await (await fetch(url)).blob();
          const dataUrl = await blobToDataURL(blob);
          engine.setArtwork(dataUrl.split(',')[1] || '');
        } catch (e) { console.warn('[Player] artwork encode', e && e.message); }
      }
    })
    .catch(() => mediaSession.setTrack(track, ''));
}

export async function playTrack(id, { autoplay = true, position = 0 } = {}) {
  const track = store.findTrack(id);
  if (!track) { toast(t('player.loadError'), 'error'); return; }
  try {
    if (engine.queueMode) {
      if (track.source !== 'native') console.warn('[Player] web-источник в APK может не играть нативно:', track.name);
      const ids = P().queue.includes(id) ? P().queue : [id];
      const payload = queuePayload(ids);
      const index = Math.max(0, payload.findIndex(x => x.id === id));
      store.setPlayer({ currentId: id, position, duration: track.duration || 0, playing: false });
      await engine.setQueue(payload, index, position, autoplay);
    } else {
      const url = await getUrl(track);
      pendingSeek = position;
      store.setPlayer({ currentId: id, position, duration: track.duration || 0, playing: false });
      await engine.load(url);
      applyVolume();
      if (autoplay) await engine.play();
      if (engine === html5) visualizer.attachAudio(audio).then(() => visualizer.resume()).catch(() => {});
    }
    applyVolume();
    visualizer.setTrack(track).catch(() => {});
    normalization.warm(track).then(() => applyVolume()).catch(() => {});
    publishTrack(track);
    mediaSession.setPosition(position, track.duration || 0, true);
    console.log(`[Player] ▶ ${track.title} (${engine.name})`);
  } catch (e) {
    console.error('[Player] playTrack', e);
    if (e && e.code === 'needRescan') toast(t('player.needRescan'), 'warning');
    else toast(t('player.loadError'), 'error');
    store.setPlayer({ playing: false });
  }
}

export async function playPause() {
  if (!P().currentId) return;
  try {
    if (P().playing) await engine.pause();
    else { visualizer.resume(); await engine.play(); }
  } catch (e) {
    console.warn('[Player] playPause', e);
    // Сервис мог быть убит системой — пересобираем очередь с текущей позиции
    if (engine.queueMode && P().currentId) {
      try { await playTrack(P().currentId, { autoplay: true, position: P().position || 0 }); return; } catch {}
    }
    store.setPlayer({ playing: false });
  }
}

export function setQueue(ids, startId) {
  store.setPlayer({ queue: ids.slice() });
  if (startId) playTrack(startId);
  else syncNativeQueue();
}

export function addToQueue(id) {
  if (P().queue.includes(id)) return;
  store.setPlayer({ queue: [...P().queue, id] });
  syncNativeQueue();
  toast(t('toast.queueAdded'), 'success');
}

export function playNext(id) {
  const q = P().queue.filter(x => x !== id);
  q.splice(q.indexOf(P().currentId) + 1, 0, id);
  store.setPlayer({ queue: q });
  syncNativeQueue();
  toast(t('toast.queueNext'), 'success');
}

export function clearQueue() {
  store.setPlayer({ queue: P().currentId ? [P().currentId] : [] });
  syncNativeQueue();
}

function nextIndex(auto) {
  const { queue, currentId, shuffle, repeat } = P();
  if (!queue.length) return null;
  if (shuffle && queue.length > 1) { let i; do { i = Math.floor(Math.random() * queue.length); } while (queue[i] === currentId); return i; }
  const i = queue.indexOf(currentId);
  if (i + 1 < queue.length) return i + 1;
  if (repeat === 'all' || !auto) return 0;
  return null;
}

export function next(auto = false) {
  if (engine.queueMode) { engine.next().catch(() => {}); return; }
  const i = nextIndex(auto);
  if (i == null) { engine.pause(); store.setPlayer({ playing: false }); return; }
  playTrack(P().queue[i]);
}

export function prev() {
  const { queue, currentId, position } = P();
  if (position > 3 || !queue.length) { seek(0); return; }
  if (engine.queueMode) { engine.prev().catch(() => {}); return; }
  const i = queue.indexOf(currentId);
  playTrack(queue[(i - 1 + queue.length) % queue.length]);
}

function onEnded() {
  if (P().repeat === 'one') { seek(0); engine.play(); return; }
  next(true);
}

export function seek(sec) {
  const d = P().duration || 0;
  const v = clamp(sec, 0, d || sec);
  try { engine.seek(v); } catch {}
  store.setPlayer({ position: v });
  mediaSession.setPosition(v, d, true);
}

export function setVolume(v) {
  v = clamp(v, 0, 1);
  store.setPlayer({ volume: v, muted: v === 0 ? P().muted : false });
  store.setSettings({ volume: v });
  applyVolume();
}

export function toggleMute() {
  const m = !P().muted;
  store.setPlayer({ muted: m });
  applyVolume();
}

export function cycleRepeat() {
  const order = ['off', 'all', 'one'];
  const r = order[(order.indexOf(P().repeat) + 1) % 3];
  store.setPlayer({ repeat: r });
  if (engine.queueMode) engine.setRepeat(r);
  toast(t('player.repeat.' + r), 'info', 1600);
}

export function toggleShuffle() {
  const s = !P().shuffle;
  store.setPlayer({ shuffle: s });
  if (engine.queueMode) engine.setShuffle(s);
  toast(t(s ? 'player.shuffle.on' : 'player.shuffle.off'), 'info', 1600);
}

/* Живой спектр: тумблер из экрана эквалайзера (native Visualizer) */
export function setSpectrum(on) {
  store.setSettings({ spectrum: !!on });
  if (engine.queueMode) engine.setVisualizer(!!on);
  console.log('[Player] спектр:', on ? 'вкл' : 'выкл');
}

export function stopAll() {
  engine.stop();
  store.setPlayer({ currentId: null, queue: [], playing: false, position: 0, duration: 0 });
  visualizer.setTrack(null);
  mediaSession.clear();
}

const persist = debounce(() => {
  const { queue, currentId, position, repeat, shuffle } = P();
  store.persistResume({ queue: store.get().settings.keepQueue ? queue : [], currentId, position, repeat, shuffle });
}, 1500);

export function init() {
  if (isNative()) {
    const n = makeOnyx();
    if (n) { engine = n; console.log('[Player] движок: OnyxPlayer (Media3, native)'); }
    else console.warn('[Player] OnyxPlayer недоступен — HTML5 fallback (фон ограничен WebView)');
  }
  audio.volume = P().volume;
  mediaSession.init({
    toggle: () => playPause(),
    next: () => next(),
    prev: () => prev(),
    seek: sec => seek(sec),
    stop: () => stopAll()
  });
  normalization.onGain(id => { if (id === P().currentId) applyVolume(); });
  store.subscribe(['player'], s => {
    persist();
    mediaSession.setPlaying(s.player.playing);
    mediaSession.setPosition(s.player.position, s.player.duration);
  });
  store.subscribe(['settings'], () => applyVolume());
  const r = store.loadResume();
  const s = store.get().settings;
  if (r && s.resume && r.currentId && store.findTrack(r.currentId)) {
    store.setPlayer({ queue: (r.queue || []).filter(id => store.findTrack(id)), repeat: r.repeat || 'off', shuffle: !!r.shuffle });
    playTrack(r.currentId, { autoplay: false, position: r.position || 0 });
    console.log('[Player] resume восстановлен');
  }
}

export default { init, playTrack, playPause, setQueue, addToQueue, playNext, clearQueue, next, prev, seek, setVolume, toggleMute, cycleRepeat, toggleShuffle, setSpectrum, stopAll };