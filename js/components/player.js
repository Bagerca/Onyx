// js/components/player.js
/* ============================================================
ONYX · Плеер — ФАСАД + ОРКЕСТРАЦИЯ.
РАЗБИЕНИЕ ПО ОТВЕТСТВЕННОСТИ:
player/urlCache.js      ключи id:mtime:size, LRU, revoke, getUrl
player/html5Engine.js   единственный <audio>, события, pendingSeek
player/nativeEngine.js  OnyxPlayer/Media3, бинды событий (+ресинк)
player/queueSync.js     ЕДИНАЯ последовательность + окно движка
player/queueOps.js      контекст/якорь/очередь + навигация
player/recover.js       политика восстановления источника
player/volume.js        громкость/нормализация/спектр
player/metadata.js      обложка → mediaSession + native artwork
player/resumeStore.js   персист позиции и контекста

ПОРЯДОК ВОСПРОИЗВЕДЕНИЯ (не менялся):
1) порядок задаёт queueSync.sequence();
2) ops.noteStart(id, source) — источник становится контекстом;
3) доставка в натив двухпутевая: бесшовный seekToIndex, иначе
   пересборка окна с центром на цели; затем queue.sync();
4) shuffle кодируется В ПОРЯДКЕ контекста (сид);
5) repeat=all делает окно циклическим.

ИЗМЕНЕНО (УРОВЕНЬ D — ГРОМКОСТЬ В ФОНЕ):
· уровень нормализации уезжает в натив ВМЕСТЕ с очередью (payload
  несёт gain/boost), поэтому автопереход при ЗАМОРОЖЕННОМ WebView
  звучит правильно — прежде новый трек играл с уровнем предыдущего;
· onGain переотправляет окно (queue.sync): сигнатура окна включает
  уровни, поэтому доехавший анализ обновляет громкость ТЕКУЩЕГО
  трека сразу и без перезапуска — и заполняет данные будущих;
· смена настроек нормализации тоже переотправляет окно: выключение
  тумблера обязано снять ослабление со всех доставленных элементов.
Прежние гарантии уровня A сохранены: playToken отсекает устаревший
запуск после ожидания уровня, prepareGain даёт бюджет 120 мс,
prefetchAhead греет следующие треки, syncGain красит нативный переход.
============================================================ */
import store from '../store.js';
import visualizer from '../services/visualizerService.js';
import mediaSession from '../services/mediaSessionService.js';
import normalization from '../services/normalizationService.js';
import { isNative, clamp } from '../utils/helpers.js';
import { toast } from './modal.js';
import { t } from '../utils/strings.js';
import { liveId } from '../services/queueContext.js';
import { newShuffleSeed } from '../utils/shuffle.js';
import { createUrlCache } from './player/urlCache.js';
import { createHtml5Engine } from './player/html5Engine.js';
import { createNativeEngine } from './player/nativeEngine.js';
import { createQueueSync } from './player/queueSync.js';
import { createQueueOps } from './player/queueOps.js';
import { createRecovery } from './player/recover.js';
import { createVolumePolicy } from './player/volume.js';
import { createMetadata } from './player/metadata.js';
import { createResumeStore } from './player/resumeStore.js';

const P = () => store.get().player;
const S = () => store.get().settings;

/* Токен запуска: отсекает устаревший playTrack после ожидания gain. */
let playToken = 0;

/* ---------- сборка листьев (порядок инициализации важен) ---------- */
const h5 = createHtml5Engine({
  onEnded: () => onEnded(),
  onError: src => onHtml5Error(src),
  onReady: () => onHtml5Ready(),
});
let engine = h5.engine;
const cache = createUrlCache({
  getLiveSrc: () => h5.currentSrc(),
  onClear: () => recovery.clear(),
});
const queue = createQueueSync({ getEngine: () => engine });
const meta = createMetadata({ getEngine: () => engine });
const resume = createResumeStore();
const ops = createQueueOps({
  getEngine: () => engine,
  playTrack: (id, opts) => playTrack(id, opts),
  seek: sec => seek(sec),
  queue,
});
const recovery = createRecovery({
  h5,
  cache,
  playTrack: (id, opts) => playTrack(id, opts),
});
const volume = createVolumePolicy({ getEngine: () => engine });

/* ---------- предзагрузка уровня следующих треков ---------- */
function prefetchAhead() {
  if (!S().normalize) return;
  const ids = [];
  const cur = P().currentId;
  if (engine.queueMode) {
    const win = queue.delivered();
    const i = win.indexOf(cur);
    if (i >= 0) ids.push(...win.slice(i + 1, i + 3));
  }
  if (!ids.length) {
    try {
      const c = ops.continuation();
      if (c && c.id) ids.push(c.id);
    } catch (e) { console.warn('[Player] continuation для prefetch', e && e.message); }
  }
  if (ids.length) volume.prefetch(ids);
}

/* ---------- кэш blob-URL (публичные обёртки прежние) ---------- */
export function invalidateTrackUrl(id) { return cache.invalidate(id); }
export function clearUrlCache() { cache.clear(); }
function onHtml5Error(src) { return recovery.onHtml5Error(src); }
function onHtml5Ready() { return recovery.onHtml5Ready(); }

/* ---------- воспроизведение ---------- */
export async function playTrack(id, { autoplay = true, position = 0, source = null } = {}) {
  const mine = ++playToken;
  const live = liveId(id) || id;
  const track = store.findTrack(live);
  if (!track) { toast(t('player.loadError'), 'error'); return; }

  /* Контекст/якорь/очередь обновляются ДО построения последовательности. */
  ops.noteStart(live, source);
  recovery.setIntent({ autoplay: !!autoplay, position: position || 0 });

  /* Уровень ДО первого сэмпла (бюджет 120 мс, никогда не бросает). */
  await volume.prepareGain(track);
  if (mine !== playToken) {
    console.log('[Player] запуск устарел пока ждали уровень — пропускаю:', track.name);
    return;
  }

  try {
    if (engine.queueMode) {
      if (track.source !== 'native') console.warn('[Player] web-источник в APK может не играть нативно:', track.name);
      store.setPlayer({ currentId: live, position, duration: track.duration || 0, playing: false });
      /* Пользовательская громкость ДО доставки окна; per-item gain
         уйдёт внутри payload и применится нативом на старте. */
      volume.applyVolume();
      const di = queue.deliveredIndex(live);
      if (di >= 0) {
        /* Бесшовно: цель уже доставлена в нативном окне. */
        await engine.seekToIndex(di, position);
        if (autoplay) await engine.play();
      } else {
        const win = queue.windowFor(live);
        const index = Math.max(0, win.index);
        await engine.setQueue(queue.payload(win.ids), index, position, autoplay);
        queue.remember(win.ids);
      }
      queue.sync();
      volume.syncVisualizer();
      prefetchAhead();
    } else {
      const url = await cache.urlFor(track);
      h5.setPendingSeek(position);
      store.setPlayer({ currentId: live, position, duration: track.duration || 0, playing: false });
      await engine.load(url);
      volume.applyVolume();
      if (autoplay) await engine.play();
      if (engine === h5.engine && S().spectrum !== false) {
        visualizer.attachAudio(h5.audio).then(() => visualizer.resume()).catch(() => {});
      }
      prefetchAhead();
    }
    volume.applyVolume();
    volume.prepareTrack(track);
    meta.publish(track);
    mediaSession.setPosition(position, track.duration || 0, true);
    console.log(`[Player] ▶ ${track.title} (${engine.name}) · очередь ${P().queue.length}`);
  } catch (e) {
    if (e && e.name === 'AbortError') {
      console.log('[Player] play() прерван более новой загрузкой (AbortError):', track.name);
      return;
    }
    if (recovery.recoverSource(live, h5.currentSrc(), (e && e.name) || 'playTrack')) return;
    console.error('[Player] playTrack', e);
    if (e && e.code === 'needRescan') toast(t('player.needRescan'), 'warning');
    else toast(t('player.loadError'), 'error');
    store.setPlayer({ playing: false });
  }
}

export async function reloadCurrent({ autoplay = null, position = null } = {}) {
  const p = P();
  const id = p.currentId;
  if (!id) return false;
  const tr = store.findTrack(id);
  if (!tr) return false;
  const dur = tr.duration || p.duration || 0;
  const raw = position != null ? position : (p.position || 0);
  const pos = dur > 0 ? clamp(raw, 0, Math.max(0, dur - 0.25)) : Math.max(0, raw);
  const play = autoplay != null ? !!autoplay : !!p.playing;
  queue.reset();
  cache.invalidate(id);
  console.log('[Player] источник перечитывается после перезаписи:', tr.name, 'pos', pos.toFixed(2), 'play', play);
  await playTrack(id, { autoplay: play, position: pos });
  return true;
}

export async function playPause() {
  if (!P().currentId) return;
  try {
    if (P().playing) await engine.pause();
    else { visualizer.resume(); volume.syncVisualizer(); await engine.play(); }
  } catch (e) {
    console.warn('[Player] playPause', e);
    if (engine.queueMode && P().currentId) {
      try { queue.reset(); await playTrack(P().currentId, { autoplay: true, position: P().position || 0 }); return; } catch (_) { /* noop */ }
    }
    store.setPlayer({ playing: false });
  }
}

/* ---------- очередь: только ручные добавления ---------- */
export function setQueue(ids, startId, source) { return ops.setQueue(ids, startId, source); }
export function playNow(id, source) { return ops.playNow(id, source); }
export function addToQueue(id, source) { return ops.addToQueue(id, source); }
export function addManyToQueue(ids, source) { return ops.addManyToQueue(ids, source); }
export function playNext(id, source) { return ops.playNext(id, source); }
export function removeFromQueue(id) { return ops.removeFromQueue(id); }
export function moveInQueue(from, to) { return ops.moveInQueue(from, to); }
export function clearQueue() { return ops.clearQueue(); }
export function queueSnapshot() { return ops.snapshot(); }
export function restoreQueue(snap) { return ops.restore(snap); }
export function queueContinuation() { return ops.continuation(); }
export function syncQueue() { return ops.syncQueue(); }
export function next(auto = false) { return ops.next(auto); }
export function prev() { return ops.prev(); }
function onEnded() { return ops.onEnded(); }

export function seek(sec) {
  const d = P().duration || 0;
  const v = clamp(sec, 0, d || sec);
  try { engine.seek(v); } catch (_) { /* noop */ }
  store.setPosition(v, d);
  mediaSession.setPosition(v, d, true);
  resume.flush('seek');
}

export function setVolume(v) {
  v = clamp(v, 0, 1);
  store.setPlayer({ volume: v, muted: v === 0 ? P().muted : false });
  store.setSettings({ volume: v });
  volume.applyVolume();
}

export function toggleMute() {
  store.setPlayer({ muted: !P().muted });
  volume.applyVolume();
}

export function cycleRepeat() {
  const order = ['off', 'all', 'one'];
  const r = order[(order.indexOf(P().repeat) + 1) % 3];
  store.setPlayer({ repeat: r });
  if (engine.queueMode) {
    engine.setRepeat(r);
    queue.sync(true);
  }
  toast(t('player.repeat.' + r), 'info', 1600);
}

export function toggleShuffle() {
  const s = !P().shuffle;
  const patch = { shuffle: s };
  if (s && !P().shuffleSeed) patch.shuffleSeed = newShuffleSeed();
  store.setPlayer(patch);
  if (engine.queueMode) queue.replace(P().position || 0, !!P().playing);
  toast(t(s ? 'player.shuffle.on' : 'player.shuffle.off'), 'info', 1600);
}

export function setSpectrum(on) {
  store.setSettings({ spectrum: !!on });
  volume.syncVisualizer();
  console.log('[Player] спектр:', on ? 'вкл' : 'выкл');
}

export function stopAll() {
  playToken++;
  engine.stop();
  queue.reset();
  cache.clear();
  store.setPlayer({
    currentId: null, queue: [], queueTrail: [], context: null, anchorId: null,
    playing: false, position: 0, duration: 0,
  });
  visualizer.setTrack(null);
  mediaSession.clear();
  if (engine.queueMode) engine.setVisualizer(false);
  resume.flush('stop');
}

/* ---------- жизненный цикл ---------- */
export function init() {
  if (isNative()) {
    const n = createNativeEngine({
      onTrack: e => {
        const id = liveId(e && e.id) || (e && e.id);
        if (!id) return;
        const tr = store.findTrack(id);
        /* Натив перешёл сам (очередь, контекст, фоновый автопереход):
           громкость он уже применил из данных окна; здесь книга
           учёта, перецентровка и добор уровня, если его не было. */
        ops.noteTrack(id);
        store.setPlayer({
          currentId: id,
          position: (e && e.position) || 0,
          duration: (e && e.duration) || (tr && tr.duration) || 0,
        });
        if (tr) volume.syncGain(tr);
        else volume.applyVolume();
        queue.sync();
        if (tr) { volume.prepareTrack(tr); meta.publish(tr); }
        prefetchAhead();
        console.log('[Player] ⏭ native track →', tr ? tr.title : id);
      },
      onPlayRequested: () => volume.syncVisualizer(),
      onEnded: () => onEnded(),
    });
    if (n) { engine = n; console.log('[Player] движок: OnyxPlayer (Media3, native)'); }
    else console.warn('[Player] OnyxPlayer недоступен — HTML5 fallback');
  }
  h5.audio.volume = P().volume;
  mediaSession.init({
    toggle: () => playPause(), next: () => next(), prev: () => prev(),
    seek: sec => seek(sec), stop: () => stopAll()
  });
  /* Уровень доехал: красим текущий трек и переотправляем окно —
     натив получит свежие gain/boost для текущего и будущих треков. */
  normalization.onGain(id => {
    if (id === P().currentId) volume.applyVolume();
    if (engine.queueMode) queue.sync();
  });
  store.subscribe(['player'], s => {
    resume.flush(s.player.playing ? 'state' : 'pause');
    mediaSession.setPlaying(s.player.playing);
    mediaSession.setPosition(s.player.position, s.player.duration);
  }, s => [s.player.currentId, s.player.playing, s.player.queue, s.player.repeat, s.player.shuffle]);
  store.subscribePosition(p => {
    resume.schedule();
    mediaSession.setPosition(p.position, p.duration);
  });
  store.subscribe(['settings'], () => {
    volume.applyVolume();
    volume.syncVisualizer();
    /* Выключение нормализации обязано снять ослабление со ВСЕХ
       доставленных элементов: payload пересчитается с gain=1. */
    if (engine.queueMode) queue.sync();
    const tr = P().currentId && store.findTrack(P().currentId);
    if (tr && S().normalize) normalization.warm(tr).then(() => volume.applyVolume()).catch(() => {});
    prefetchAhead();
  }, s => [s.settings.normalize, s.settings.normalizeTarget, s.settings.spectrum]);
  store.subscribe(['library'], () => {
    const id = P().currentId;
    if (!id) return;
    const tr = store.findTrack(id);
    if (!tr) { cache.invalidate(id); return; }
    cache.dropStale(id, cache.keyOf(tr));
  }, s => [s.library.tracks]);
  document.addEventListener('visibilitychange', volume.syncVisualizer);
  window.addEventListener('onyx:perf', volume.syncVisualizer);
  const r = store.loadResume();
  const s = S();
  if (r && s.resume && r.currentId && store.findTrack(r.currentId)) {
    const tr = store.findTrack(r.currentId);
    const pos = Math.max(0, Number(r.position) || 0);
    store.setPlayer({
      currentId: r.currentId,
      position: pos,
      duration: tr.duration || 0,
      playing: false,
      queue: (r.queue || []).filter(id => store.findTrack(id)),
      queueTrail: [],
      context: r.context || null,
      anchorId: (r.anchorId && store.findTrack(r.anchorId)) ? r.anchorId : null,
      repeat: r.repeat || 'off',
      shuffle: !!r.shuffle,
      shuffleSeed: Number(r.shuffleSeed) || 0,
    });
    playTrack(r.currentId, { autoplay: false, position: pos });
    console.log('[Player] resume восстановлен:', tr.name, 'pos', pos.toFixed(1),
      '· контекст', (r.context && r.context.kind) || 'library');
  }
}

// TODO: Future Enhancement — gapless/crossfade и playbackSpeed поверх
// контракта движков (queueSync/html5Engine/nativeEngine уже изолированы).
export default {
  init, playTrack, playPause, playNow, setQueue, addToQueue, addManyToQueue, playNext, clearQueue, syncQueue,
  removeFromQueue, moveInQueue, queueSnapshot, restoreQueue, queueContinuation,
  next, prev, seek, setVolume, toggleMute, cycleRepeat, toggleShuffle,
  setSpectrum, stopAll, invalidateTrackUrl, clearUrlCache, reloadCurrent
};