// js/components/player.js
/* ============================================================
ONYX · Плеер — ФАСАД + ОРКЕСТРАЦИЯ.
РАЗБИЕНИЕ ПО ОТВЕТСТВЕННОСТИ:
player/urlCache.js      ключи id:mtime:size, LRU, revoke, getUrl
player/html5Engine.js   единственный <audio>, события, pendingSeek
player/nativeEngine.js  OnyxPlayer/Media3, бинды событий
player/queueSync.js     payload/сигнатура/updateQueue (владелец сигнатуры)
player/queueOps.js      операции очереди (партия C · шов 1)
player/recover.js       политика восстановления источника (партия C · шов 2)
player/volume.js        громкость/нормализация/спектр (партия C · шов 3)
player/metadata.js      обложка → mediaSession + native artwork
player/resumeStore.js   персист позиции (throttle + flush)
ИЗМЕНЕНО (партия C · шов 3): applyVolume/prepareTrack/syncVisualizer
переехали в player/volume.js с инъекцией getEngine. Здесь остались
вызовы volume.applyVolume / volume.prepareTrack / volume.syncVisualizer —
публичный контракт не меняется.
Здесь только политика и публичный контракт: выбор движка,
playTrack/reloadCurrent, транспорт, подписки Store, resume.
КОНТРАКТ НЕ ИЗМЕНИЛСЯ: путь импорта прежний (components/player.js),
named-экспорты и default-объект те же — потребители (app, miniPlayer,
trackMenu, libraryView, collections/shared, trimmer/saveFlow,
settings/playbackSection, equalizerView, views/player/adapter)
не правятся.
Поведение перенесено 1:1:
· ключ кэша = id:mtime:size, URL текущего трека не отзывается,
  LRU(30) защищает currentId, stopAll чистит кэш и сигнатуру;
· одноразовое восстановление источника по ошибке загрузки —
  страховка от изменений файла мимо приложения (player/recover.js);
· reloadCurrent сбрасывает сигнатуру нативной очереди (иначе
  playTrack пошёл бы по seekToIndex и Media3 держал бы старый
  подготовленный источник), клампит позицию, повторяет play/pause;
· спектр включается только когда он нужен и экран видим (player/volume.js).
ФИКС ШТОРМА AbortError (быстрое переключение треков) — в recover.js:
· AbortError от play() — гонка навигации, НЕ устаревший файл: без
  тоста, без recoverSource, без записи playing:false;
· recoverSource не лечит id, который уже не currentId;
· MEDIA_ERR_ABORTED (code 1) на <audio> игнорируется.
ФИКС «RELOAD НА ЭКРАНЕ ПЛЕЕРА ЗАПУСКАЕТ ТРЕК С НАЧАЛА» (две причины):
1) персист позиции был debounce(1500) и тики позиции сбрасывали его
   таймер — за время воспроизведения снимок не писался ни разу.
   Теперь player/resumeStore.js: throttle + flush на паузу/смену
   трека/стоп и по pagehide/visibilitychange;
2) init() звал playTrack, который в web-ветке ставит currentId
   ТОЛЬКО после await urlFor. router.start() → playerView.mount()
   отрабатывает в том же тике, видел currentId=null и считал
   deep-link новым треком → playTrack(id) c position=0/autoplay.
   Теперь resume объявляет состояние СИНХРОННО до загрузки
   источника, и mount видит «это уже текущий трек».
============================================================ */
import store from '../store.js';
import visualizer from '../services/visualizerService.js';
import mediaSession from '../services/mediaSessionService.js';
import normalization from '../services/normalizationService.js';
import { isNative, clamp } from '../utils/helpers.js';
import { toast } from './modal.js';
import { t } from '../utils/strings.js';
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
/* Очередь: зависимости инъектируются, движок берётся в момент вызова. */
const ops = createQueueOps({
  getEngine: () => engine,
  playTrack: (id, opts) => playTrack(id, opts),
  seek: sec => seek(sec),
  queue,
});
/* Восстановление: html5-специфичная политика, зависимости инъектируются. */
const recovery = createRecovery({
  h5,
  cache,
  playTrack: (id, opts) => playTrack(id, opts),
});
/* Громкость/нормализация/спектр: движок берётся в момент вызова. */
const volume = createVolumePolicy({ getEngine: () => engine });

/* ---------- кэш blob-URL (публичные обёртки прежние) ---------- */
/** Все версии трека вон из кэша (файл изменился / переименован). */
export function invalidateTrackUrl(id) { return cache.invalidate(id); }
export function clearUrlCache() { cache.clear(); }

/* ---------- политика событий HTML5 (делегирование player/recover.js) ---------- */
function onHtml5Error(src) { return recovery.onHtml5Error(src); }
function onHtml5Ready() { return recovery.onHtml5Ready(); }

/* ---------- воспроизведение ---------- */
export async function playTrack(id, { autoplay = true, position = 0 } = {}) {
  const track = store.findTrack(id);
  if (!track) { toast(t('player.loadError'), 'error'); return; }
  recovery.setIntent({ autoplay: !!autoplay, position: position || 0 });
  try {
    if (engine.queueMode) {
      if (track.source !== 'native') console.warn('[Player] web-источник в APK может не играть нативно:', track.name);
      const ids = P().queue.includes(id) ? P().queue : [id];
      const sig = queue.sigOf(ids);
      const index = Math.max(0, ids.indexOf(id));
      store.setPlayer({ currentId: id, position, duration: track.duration || 0, playing: false });
      if (queue.isCurrent(sig)) {
        // Очередь уже в нативе — только переход к индексу
        await engine.seekToIndex(index, position);
        if (autoplay) await engine.play();
      } else {
        await engine.setQueue(queue.payload(ids), index, position, autoplay);
        queue.remember(sig);
      }
      volume.syncVisualizer();
    } else {
      const url = await cache.urlFor(track);
      h5.setPendingSeek(position);
      store.setPlayer({ currentId: id, position, duration: track.duration || 0, playing: false });
      await engine.load(url);
      volume.applyVolume();
      if (autoplay) await engine.play();
      if (engine === h5.engine && S().spectrum !== false) {
        visualizer.attachAudio(h5.audio).then(() => visualizer.resume()).catch(() => {});
      }
    }
    volume.applyVolume();
    volume.prepareTrack(track);
    meta.publish(track);
    mediaSession.setPosition(position, track.duration || 0, true);
    console.log(`[Player] ▶ ${track.title} (${engine.name})`);
  } catch (e) {
    /* AbortError: play() прерван более новым load()/play() (быстрый next).
    Состоянием владеет свежий вызов — без тоста, без recovery, без записи
    playing:false. Именно это лечит шторм AbortError + ложные тосты. */
    if (e && e.name === 'AbortError') {
      console.log('[Player] play() прерван более новой загрузкой (AbortError):', track.name);
      return;
    }
    // Файл изменился под нами → тихо пересоздаём источник, без тоста.
    if (recovery.recoverSource(id, h5.currentSrc(), (e && e.name) || 'playTrack')) return;
    console.error('[Player] playTrack', e);
    if (e && e.code === 'needRescan') toast(t('player.needRescan'), 'warning');
    else toast(t('player.loadError'), 'error');
    store.setPlayer({ playing: false });
  }
}

/**
* Файл перезаписан под нами (обрезка/редактор): перечитать источник.
* Сбрасывает сигнатуру нативной очереди, чтобы Media3 подготовил
* документ заново, а не продолжал играть старый буфер. Позиция
* клампится по новой длительности; play/pause сохраняется.
*/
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

/* ---------- очередь (делегирование player/queueOps.js) ---------- */
export function setQueue(ids, startId) { return ops.setQueue(ids, startId); }
export function addToQueue(id) { return ops.addToQueue(id); }
export function playNext(id) { return ops.playNext(id); }
export function clearQueue() { return ops.clearQueue(); }
/**
* Принудительная синхронизация нативной очереди (force updateQueue).
* Аддитивный контракт для services/renameService: после массового
* переименования очередь в Store уже несёт новые id/URI — натив
* должен заменить мёртвые ссылки без перезапуска текущего трека.
* В html5-режиме и без текущего трека — no-op.
*/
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
  /* Перемотка — значимая точка: снимок сразу, без ожидания окна. */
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
  volume.syncVisualizer();
  console.log('[Player] спектр:', on ? 'вкл' : 'выкл');
}

export function stopAll() {
  engine.stop();
  queue.reset();
  cache.clear();                      // ← без этого переживал и сброс, и рескан
  store.setPlayer({ currentId: null, queue: [], playing: false, position: 0, duration: 0 });
  visualizer.setTrack(null);
  mediaSession.clear();
  if (engine.queueMode) engine.setVisualizer(false);
  /* Пустой снимок сразу: выключенный трек не должен воскреснуть
  после перезагрузки страницы. */
  resume.flush('stop');
}

/* ---------- жизненный цикл ---------- */
export function init() {
  if (isNative()) {
    const n = createNativeEngine({
      onTrack: e => {
        const tr = store.findTrack(e.id);
        store.setPlayer({ currentId: e.id, position: e.position || 0, duration: e.duration || (tr && tr.duration) || 0 });
        if (tr) { volume.prepareTrack(tr); meta.publish(tr); }
        console.log('[Player] ⏭ native track →', tr ? tr.title : e.id);
      },
      onPlayRequested: () => volume.syncVisualizer(),
    });
    if (n) { engine = n; console.log('[Player] движок: OnyxPlayer (Media3, native)'); }
    else console.warn('[Player] OnyxPlayer недоступен — HTML5 fallback');
  }
  h5.audio.volume = P().volume;
  mediaSession.init({
    toggle: () => playPause(), next: () => next(), prev: () => prev(),
    seek: sec => seek(sec), stop: () => stopAll()
  });
  normalization.onGain(id => { if (id === P().currentId) volume.applyVolume(); });
  store.subscribe(['player'], s => {
    /* Смена трека / play-pause / очередь — значимые точки, пишем сразу. */
    resume.flush(s.player.playing ? 'state' : 'pause');
    mediaSession.setPlaying(s.player.playing);
    mediaSession.setPosition(s.player.position, s.player.duration);
  }, s => [s.player.currentId, s.player.playing, s.player.queue, s.player.repeat, s.player.shuffle]);
  /* Тики позиции — throttle: окно гарантировано, таймер не сбрасывается. */
  store.subscribePosition(p => {
    resume.schedule();
    mediaSession.setPosition(p.position, p.duration);
  });
  store.subscribe(['settings'], () => {
    volume.applyVolume();
    volume.syncVisualizer();
    const tr = P().currentId && store.findTrack(P().currentId);
    if (tr && S().normalize) normalization.warm(tr).then(() => volume.applyVolume()).catch(() => {});
  }, s => [s.settings.normalize, s.settings.normalizeTarget, s.settings.spectrum]);
  /* Файл перезаписан/переименован редактором или триммером —
  мёртвый blob-URL не должен дожить до следующего play. */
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
    /* Состояние объявляем СИНХРОННО, до первой await в playTrack:
    router.start() → playerView.mount() идёт в том же тике и не
    должен принять deep-link за новый трек (иначе position=0). */
    store.setPlayer({
      currentId: r.currentId,
      position: pos,
      duration: tr.duration || 0,
      playing: false,
      queue: (r.queue || []).filter(id => store.findTrack(id)),
      repeat: r.repeat || 'off',
      shuffle: !!r.shuffle,
    });
    playTrack(r.currentId, { autoplay: false, position: pos });
    console.log('[Player] resume восстановлен:', tr.name, 'pos', pos.toFixed(1));
  }
}

// TODO: Future Enhancement — gapless/crossfade и playbackSpeed поверх
// контракта движков (queueSync/html5Engine/nativeEngine уже изолированы).
export default {
  init, playTrack, playPause, setQueue, addToQueue, playNext, clearQueue, syncQueue,
  next, prev, seek, setVolume, toggleMute, cycleRepeat, toggleShuffle,
  setSpectrum, stopAll, invalidateTrackUrl, clearUrlCache, reloadCurrent
};