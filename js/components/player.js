// js/components/player.js
/* ============================================================
ONYX · Плеер.
ОПТИМИЗАЦИЯ:
· Тап по треку в ТОЙ ЖЕ очереди не пересылает MediaItem через
  мост — вызывается seekToIndex. Сигнатура очереди кэшируется.
· normalization.warm() и visualizer.setTrack() — только когда
  функция реально включена.
· Позиция идёт в store.setPosition → отдельный канал.

ФИКС ERR_UPLOAD_FILE_CHANGED / NotSupportedError:
blob-URL кэшировался по track.id и НЕ инвалидировался никогда.
File от showDirectoryPicker — ленивая ссылка на диск со снапшотом
mtime/size; после перезаписи файла (редактор тегов, обрезка) старый
URL становится нечитаемым, а ключ id не менялся → трек, который уже
слушали, переставал играть даже после рескана.
Теперь:
· ключ кэша = id:mtime:size (версия содержимого);
· invalidateTrackUrl(id) / clearUrlCache(), stopAll чистит кэш;
· одноразовое восстановление источника по ошибке загрузки —
  страховка от изменений файла мимо приложения;
· URL текущего трека никогда не отзывается.
============================================================ */
import store from '../store.js';
import fileService from '../services/fileService.js';
import tagService from '../services/tagService.js';
import visualizer from '../services/visualizerService.js';
import mediaSession from '../services/mediaSessionService.js';
import normalization from '../services/normalizationService.js';
import perf from '../utils/perf.js';
import { isNative, capPlugin, clamp, debounce, blobToDataURL } from '../utils/helpers.js';
import { toast } from './modal.js';
import { t } from '../utils/strings.js';

const P = () => store.get().player;
const S = () => store.get().settings;

const URL_CAP = 30;
const urlCache = new Map();          // `${id}:${mtime}:${size}` → { url, id }
const recovering = new Set();        // id → идёт одноразовое восстановление
let lastIntent = { autoplay: false, position: 0 };

let pendingSeek = 0, lastTimeTick = 0;
let nativeQueueSig = null;

const audio = new Audio();
audio.preload = 'metadata';

const html5 = {
  name: 'html5',
  load(url) { audio.src = url; audio.load(); },
  play() { return audio.play(); },
  pause() { audio.pause(); },
  seek(sec) { audio.currentTime = sec; },
  volume(v) { audio.volume = v; },
  stop() { audio.pause(); audio.removeAttribute('src'); try { audio.load(); } catch (_) { /* noop */ } }
};

/* ---------- кэш blob-URL по версии файла ---------- */
function urlKeyOf(track) {
  return `${track.id}:${track.mtime || 0}:${track.size || 0}`;
}

function revokeUrl(url) {
  if (!url || !url.startsWith('blob:')) return;
  if (url === audio.getAttribute('src')) return; // живой источник не трогаем
  try { URL.revokeObjectURL(url); } catch (_) { /* noop */ }
}

/** Все версии трека вон из кэша (файл изменился / переименован). */
export function invalidateTrackUrl(id) {
  if (!id) return 0;
  let n = 0;
  for (const [key, rec] of [...urlCache]) {
    if (rec.id !== id) continue;
    revokeUrl(rec.url);
    urlCache.delete(key);
    n++;
  }
  if (n) console.log('[Player] blob-URL сброшен для трека:', id, '(' + n + ')');
  return n;
}

export function clearUrlCache() {
  for (const rec of urlCache.values()) revokeUrl(rec.url);
  urlCache.clear();
  recovering.clear();
}

function trimUrlCache() {
  const cur = P().currentId;
  while (urlCache.size > URL_CAP) {
    let victim = null;
    for (const [key, rec] of urlCache) { if (rec.id !== cur) { victim = key; break; } }
    if (!victim) break;
    const rec = urlCache.get(victim);
    revokeUrl(rec.url);
    urlCache.delete(victim);
  }
}

async function getUrl(track) {
  const key = urlKeyOf(track);
  const hit = urlCache.get(key);
  if (hit) {
    urlCache.delete(key);
    urlCache.set(key, hit);           // LRU-touch
    return hit.url;
  }
  invalidateTrackUrl(track.id);       // устаревшие версии этого же трека
  const url = await fileService.playableUrl(track);
  urlCache.set(key, { url, id: track.id });
  trimUrlCache();
  return url;
}

/**
 * Одноразовое восстановление: файл на диске изменился под нами.
 * Снимаем мёртвый источник, сбрасываем кэш и повторяем загрузку
 * с тем же намерением (autoplay/position). true = восстановление
 * запущено, наверх ошибку не отдаём.
 */
function recoverSource(id, src, why) {
  if (!id || !src || !src.startsWith('blob:')) return false;
  if (recovering.has(id)) return false;
  const tr = store.findTrack(id);
  if (!tr) return false;
  recovering.add(id);
  console.warn('[Player] источник устарел (' + why + '), пересоздаю blob-URL:', tr.name);
  const intent = { ...lastIntent };
  const position = P().position || intent.position || 0;
  try { html5.stop(); } catch (_) { /* noop */ }
  invalidateTrackUrl(id);
  setTimeout(() => {
    playTrack(id, { autoplay: intent.autoplay, position })
      .catch(e => console.error('[Player] восстановление не удалось:', e))
      .finally(() => { setTimeout(() => recovering.delete(id), 4000); });
  }, 60);
  return true;
}

/* ---------- события audio ---------- */
audio.addEventListener('timeupdate', () => {
  const now = performance.now();
  if (now - lastTimeTick < 250) return;
  lastTimeTick = now;
  store.setPosition(audio.currentTime || 0, 0);
});

audio.addEventListener('loadedmetadata', () => {
  if (Number.isFinite(audio.duration)) store.setPlayer({ duration: audio.duration });
  if (pendingSeek > 0) { try { audio.currentTime = pendingSeek; } catch (_) { /* noop */ } pendingSeek = 0; }
  const id = P().currentId;
  if (id && recovering.has(id)) {
    recovering.delete(id);
    console.log('[Player] источник восстановлен:', id);
  }
});

audio.addEventListener('play', () => { store.setPlayer({ playing: true }); visualizer.resume(); });
audio.addEventListener('pause', () => store.setPlayer({ playing: false }));
audio.addEventListener('ended', () => onEnded());

audio.addEventListener('error', () => {
  const src = audio.getAttribute('src');
  if (!src) return;
  if (recoverSource(P().currentId, src, 'error event')) return;
  console.error('[Player] ошибка загрузки', src);
  toast(t('player.loadError'), 'error');
  store.setPlayer({ playing: false });
});

/* ---------- нативный движок ---------- */
function makeOnyx() {
  const OP = capPlugin('OnyxPlayer');
  if (!OP || typeof OP.setQueue !== 'function') return null;
  let notifAsked = false, vizAsked = false;
  const bind = (ev, fn) => { try { OP.addListener(ev, fn); } catch (e) { console.warn('[Player] listener ' + ev, e); } };

  bind('track', e => {
    const tr = store.findTrack(e.id);
    store.setPlayer({ currentId: e.id, position: e.position || 0, duration: e.duration || (tr && tr.duration) || 0 });
    if (tr) { prepareTrack(tr); publishTrack(tr); }
    console.log('[Player] ⏭ native track →', tr ? tr.title : e.id);
  });
  bind('state', e => store.setPlayer({ playing: !!e.playing }));
  bind('position', e => store.setPosition(e.position || 0, e.duration || 0));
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
    async seekToIndex(index, position) { await OP.seekToIndex({ index, position: position || 0 }); },
    async updateQueue(tracks) { try { await OP.updateQueue({ tracks }); } catch (e) { console.warn('[Player] updateQueue', e && e.message); } },
    async play() {
      if (!notifAsked) {
        notifAsked = true;
        OP.requestNotifications().catch(() => {}).then(() => syncVisualizer());
      }
      await OP.play();
    },
    async pause() { await OP.pause(); },
    async seek(sec) { await OP.seekTo({ position: sec }); },
    async volume(v) { try { await OP.setVolume({ volume: v }); } catch (_) { /* noop */ } },
    async next() { await OP.seekNext(); },
    async prev() { await OP.seekPrevious(); },
    async setShuffle(on) { try { await OP.setShuffle({ enabled: !!on }); } catch (_) { /* noop */ } },
    async setRepeat(mode) { try { await OP.setRepeat({ mode }); } catch (_) { /* noop */ } },
    async setArtwork(b64) { try { await OP.setArtwork({ base64: b64 }); } catch (e) { console.warn('[Player] artwork', e && e.message); } },
    async setVisualizer(on) { try { await OP.setVisualizer({ enabled: !!on }); } catch (_) { /* noop */ } },
    async stop() { try { await OP.stop(); } catch (_) { /* noop */ } },
    markVisualizerAsked() { vizAsked = true; }
  };
}

let engine = html5;

function queuePayload(ids) {
  const out = [];
  for (const id of ids) {
    const tr = store.findTrack(id);
    if (!tr) continue;
    out.push({ id: tr.id, uri: tr.uri || tr.path || '', title: tr.title || tr.name || '', artist: tr.artist || '', album: tr.album || '' });
  }
  return out;
}

function sigOf(ids) { return ids.length + ':' + ids.join(','); }

function syncNativeQueue(force = false) {
  if (!engine.queueMode || !P().currentId) return;
  const sig = sigOf(P().queue);
  if (!force && sig === nativeQueueSig) return;
  nativeQueueSig = sig;
  engine.updateQueue(queuePayload(P().queue));
}

/* Спектр: включаем только когда он нужен и экран видим */
function syncVisualizer() {
  if (!engine.queueMode) return;
  const want = S().spectrum !== false && !document.hidden && !!P().currentId;
  engine.setVisualizer(want);
  if (engine.markVisualizerAsked) engine.markVisualizerAsked();
}

function applyVolume() {
  const p = P(), s = S();
  const gain = s.normalize ? normalization.gainFor(p.currentId, s.normalizeTarget) : 1;
  engine.volume(p.muted ? 0 : clamp(p.volume * gain, 0, 1));
}

/* Тяжёлая подготовка — только по включённым настройкам */
function prepareTrack(track) {
  const s = S();
  if (s.normalize) normalization.warm(track).then(() => applyVolume()).catch(() => {});
  if (s.spectrum !== false && !engine.queueMode) visualizer.setTrack(track).catch(() => {});
}

function publishTrack(track) {
  tagService.ensureCover(track)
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
  lastIntent = { autoplay: !!autoplay, position: position || 0 };
  try {
    if (engine.queueMode) {
      if (track.source !== 'native') console.warn('[Player] web-источник в APK может не играть нативно:', track.name);
      const ids = P().queue.includes(id) ? P().queue : [id];
      const sig = sigOf(ids);
      const index = Math.max(0, ids.indexOf(id));
      store.setPlayer({ currentId: id, position, duration: track.duration || 0, playing: false });
      if (sig === nativeQueueSig) {
        // Очередь уже в нативе — только переход к индексу
        await engine.seekToIndex(index, position);
        if (autoplay) await engine.play();
      } else {
        await engine.setQueue(queuePayload(ids), index, position, autoplay);
        nativeQueueSig = sig;
      }
      syncVisualizer();
    } else {
      const url = await getUrl(track);
      pendingSeek = position;
      store.setPlayer({ currentId: id, position, duration: track.duration || 0, playing: false });
      await engine.load(url);
      applyVolume();
      if (autoplay) await engine.play();
      if (engine === html5 && S().spectrum !== false) {
        visualizer.attachAudio(audio).then(() => visualizer.resume()).catch(() => {});
      }
    }
    applyVolume();
    prepareTrack(track);
    publishTrack(track);
    mediaSession.setPosition(position, track.duration || 0, true);
    console.log(`[Player] ▶ ${track.title} (${engine.name})`);
  } catch (e) {
    // Файл изменился под нами → тихо пересоздаём источник, без тоста.
    if (recoverSource(id, audio.getAttribute('src'), (e && e.name) || 'playTrack')) return;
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
    else { visualizer.resume(); syncVisualizer(); await engine.play(); }
  } catch (e) {
    console.warn('[Player] playPause', e);
    if (engine.queueMode && P().currentId) {
      try { nativeQueueSig = null; await playTrack(P().currentId, { autoplay: true, position: P().position || 0 }); return; } catch (_) { /* noop */ }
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
  syncNativeQueue(true);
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
  try { engine.seek(v); } catch (_) { /* noop */ }
  store.setPosition(v, d);
  mediaSession.setPosition(v, d, true);
}

export function setVolume(v) {
  v = clamp(v, 0, 1);
  store.setPlayer({ volume: v, muted: v === 0 ? P().muted : false });
  store.setSettings({ volume: v });
  applyVolume();
}

export function toggleMute() {
  store.setPlayer({ muted: !P().muted });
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

export function setSpectrum(on) {
  store.setSettings({ spectrum: !!on });
  syncVisualizer();
  console.log('[Player] спектр:', on ? 'вкл' : 'выкл');
}

export function stopAll() {
  engine.stop();
  nativeQueueSig = null;
  clearUrlCache();                    // ← без этого переживал и сброс, и рескан
  store.setPlayer({ currentId: null, queue: [], playing: false, position: 0, duration: 0 });
  visualizer.setTrack(null);
  mediaSession.clear();
  if (engine.queueMode) engine.setVisualizer(false);
}

const persist = debounce(() => {
  const { queue, currentId, position, repeat, shuffle } = P();
  store.persistResume({ queue: store.get().settings.keepQueue ? queue : [], currentId, position, repeat, shuffle });
}, 1500);

export function init() {
  if (isNative()) {
    const n = makeOnyx();
    if (n) { engine = n; console.log('[Player] движок: OnyxPlayer (Media3, native)'); }
    else console.warn('[Player] OnyxPlayer недоступен — HTML5 fallback');
  }
  audio.volume = P().volume;
  mediaSession.init({
    toggle: () => playPause(), next: () => next(), prev: () => prev(),
    seek: sec => seek(sec), stop: () => stopAll()
  });
  normalization.onGain(id => { if (id === P().currentId) applyVolume(); });

  store.subscribe(['player'], s => {
    persist();
    mediaSession.setPlaying(s.player.playing);
    mediaSession.setPosition(s.player.position, s.player.duration);
  }, s => [s.player.currentId, s.player.playing, s.player.queue, s.player.repeat, s.player.shuffle]);

  store.subscribePosition(p => { persist(); mediaSession.setPosition(p.position, p.duration); });

  store.subscribe(['settings'], () => {
    applyVolume();
    syncVisualizer();
    const tr = P().currentId && store.findTrack(P().currentId);
    if (tr && S().normalize) normalization.warm(tr).then(() => applyVolume()).catch(() => {});
  }, s => [s.settings.normalize, s.settings.normalizeTarget, s.settings.spectrum]);

  /* Файл перезаписан/переименован редактором или триммером —
     мёртвый blob-URL не должен дожить до следующего play. */
  store.subscribe(['library'], () => {
    const id = P().currentId;
    if (!id) return;
    const tr = store.findTrack(id);
    if (!tr) { invalidateTrackUrl(id); return; }
    const key = urlKeyOf(tr);
    for (const [k, rec] of urlCache) {
      if (rec.id === id && k !== key) { revokeUrl(rec.url); urlCache.delete(k); }
    }
  }, s => [s.library.tracks]);

  document.addEventListener('visibilitychange', syncVisualizer);
  window.addEventListener('onyx:perf', syncVisualizer);

  const r = store.loadResume();
  const s = S();
  if (r && s.resume && r.currentId && store.findTrack(r.currentId)) {
    store.setPlayer({ queue: (r.queue || []).filter(id => store.findTrack(id)), repeat: r.repeat || 'off', shuffle: !!r.shuffle });
    playTrack(r.currentId, { autoplay: false, position: r.position || 0 });
    console.log('[Player] resume восстановлен');
  }
}

export default {
  init, playTrack, playPause, setQueue, addToQueue, playNext, clearQueue,
  next, prev, seek, setVolume, toggleMute, cycleRepeat, toggleShuffle,
  setSpectrum, stopAll, invalidateTrackUrl, clearUrlCache
};