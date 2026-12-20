// js/components/player.js
/* ============================================================
ONYX · Плеер — ФАСАД + ОРКЕСТРАЦИЯ.
РАЗБИЕНИЕ ПО ОТВЕТСТВЕННОСТИ:
player/urlCache.js      ключи id:mtime:size, LRU, revoke, getUrl
player/html5Engine.js   единственный <audio>, события, pendingSeek
player/nativeEngine.js  OnyxPlayer/Media3, бинды событий
player/queueSync.js     payload/сигнатура/updateQueue (владелец сигнатуры)
player/metadata.js      обложка → mediaSession + native artwork
player/resumeStore.js   персист позиции (throttle + flush)
Здесь только политика и публичный контракт: выбор движка,
playTrack/reloadCurrent, восстановление источника, громкость и
спектр, транспорт/очередь, подписки Store, resume.
КОНТРАКТ НЕ ИЗМЕНИЛСЯ: путь импорта прежний (components/player.js),
named-экспорты и default-объект те же — потребители (app, miniPlayer,
trackMenu, libraryView, collections/shared, trimmer/saveFlow,
settings/playbackSection, equalizerView, views/player/adapter)
не правятся.
Поведение перенесено 1:1:
· ключ кэша = id:mtime:size, URL текущего трека не отзывается,
LRU(30) защищает currentId, stopAll чистит кэш и сигнатуру;
· одноразовое восстановление источника по ошибке загрузки —
страховка от изменений файла мимо приложения;
· reloadCurrent сбрасывает сигнатуру нативной очереди (иначе
playTrack пошёл бы по seekToIndex и Media3 держал бы старый
подготовленный источник), клампит позицию, повторяет play/pause;
· спектр включается только когда он нужен и экран видим.
ФИКС ШТОРМА AbortError (быстрое переключение треков):
· AbortError от play() — это гонка навигации (новый load/play прервал
этот вызов), а НЕ устаревший файл: без тоста, без recoverSource,
без записи playing:false — состоянием владеет более свежий вызов;
· recoverSource не лечит id, который уже не currentId (stop() убил бы
свежий источник, а повторный play вернул бы устаревший трек);
· MEDIA_ERR_ABORTED (code 1) на <audio> игнорируется как прерванная
загрузка, а не ошибка воспроизведения.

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
import { createMetadata } from './player/metadata.js';
import { createResumeStore } from './player/resumeStore.js';

const P = () => store.get().player;
const S = () => store.get().settings;
const recovering = new Set();        // id → идёт одноразовое восстановление
let lastIntent = { autoplay: false, position: 0 };

/* ---------- сборка листьев (порядок инициализации важен) ---------- */
const h5 = createHtml5Engine({
  onEnded: () => onEnded(),
  onError: src => onHtml5Error(src),
  onReady: () => onHtml5Ready(),
});
let engine = h5.engine;
const cache = createUrlCache({
  getLiveSrc: () => h5.currentSrc(),
  onClear: () => recovering.clear(),
});
const queue = createQueueSync({ getEngine: () => engine });
const meta = createMetadata({ getEngine: () => engine });
const resume = createResumeStore();

/* ---------- кэш blob-URL (публичные обёртки прежние) ---------- */
/** Все версии трека вон из кэша (файл изменился / переименован). */
export function invalidateTrackUrl(id) { return cache.invalidate(id); }
export function clearUrlCache() { cache.clear(); }

/**
 * Одноразовое восстановление: файл на диске изменился под нами.
 * Снимаем мёртвый источник, сбрасываем кэш и повторяем загрузку
 * с тем же намерением (autoplay/position). true = восстановление
 * запущено, наверх ошибку не отдаём.
 */
function recoverSource(id, src, why) {
  if (!id || !src || !src.startsWith('blob:')) return false;
  /* AbortError — не устаревание файла, а гонка load()/play(): новый
     трек уже владеет плеером. Лечить тут нечего (фикс шторма из лога). */
  if (why === 'AbortError') return false;
  /* Более свежий вызов playTrack уже сменил currentId — stop() убил бы
     его источник, а повторный play вернул бы устаревший трек. */
  if (P().currentId !== id) return false;
  if (recovering.has(id)) return false;
  const tr = store.findTrack(id);
  if (!tr) return false;
  recovering.add(id);
  console.warn('[Player] источник устарел (' + why + '), пересоздаю blob-URL:', tr.name);
  const intent = { ...lastIntent };
  const position = P().position || intent.position || 0;
  try { h5.engine.stop(); } catch (_) { /* noop */ }
  cache.invalidate(id);
  setTimeout(() => {
    playTrack(id, { autoplay: intent.autoplay, position })
      .catch(e => console.error('[Player] восстановление не удалось:', e))
      .finally(() => { setTimeout(() => recovering.delete(id), 4000); });
  }, 60);
  return true;
}

/* ---------- политика событий HTML5 (хуки движка) ---------- */
function onHtml5Error(src) {
  /* MEDIA_ERR_ABORTED (code 1): загрузку прервал новый load() — это
     гонка переключения треков, а не битый файл. Не тостим и не лечим. */
  const mediaErr = h5.audio && h5.audio.error;
  if (mediaErr && mediaErr.code === 1) {
    console.log('[Player] загрузка прервана новой (MEDIA_ERR_ABORTED) — пропускаю');
    return;
  }
  if (recoverSource(P().currentId, src, 'error event')) return;
  console.error('[Player] ошибка загрузки', src);
  toast(t('player.loadError'), 'error');
  store.setPlayer({ playing: false });
}

function onHtml5Ready() {
  const id = P().currentId;
  if (id && recovering.has(id)) {
    recovering.delete(id);
    console.log('[Player] источник восстановлен:', id);
  }
}

/* ---------- спектр / громкость / подготовка ---------- */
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

/* ---------- воспроизведение ---------- */
export async function playTrack(id, { autoplay = true, position = 0 } = {}) {
  const track = store.findTrack(id);
  if (!track) { toast(t('player.loadError'), 'error'); return; }
  lastIntent = { autoplay: !!autoplay, position: position || 0 };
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
      syncVisualizer();
    } else {
      const url = await cache.urlFor(track);
      h5.setPendingSeek(position);
      store.setPlayer({ currentId: id, position, duration: track.duration || 0, playing: false });
      await engine.load(url);
      applyVolume();
      if (autoplay) await engine.play();
      if (engine === h5.engine && S().spectrum !== false) {
        visualizer.attachAudio(h5.audio).then(() => visualizer.resume()).catch(() => {});
      }
    }
    applyVolume();
    prepareTrack(track);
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
    if (recoverSource(id, h5.currentSrc(), (e && e.name) || 'playTrack')) return;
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
    else { visualizer.resume(); syncVisualizer(); await engine.play(); }
  } catch (e) {
    console.warn('[Player] playPause', e);
    if (engine.queueMode && P().currentId) {
      try { queue.reset(); await playTrack(P().currentId, { autoplay: true, position: P().position || 0 }); return; } catch (_) { /* noop */ }
    }
    store.setPlayer({ playing: false });
  }
}

/* ---------- очередь ---------- */
export function setQueue(ids, startId) {
  store.setPlayer({ queue: ids.slice() });
  if (startId) playTrack(startId);
  else queue.sync();
}

export function addToQueue(id) {
  if (P().queue.includes(id)) return;
  store.setPlayer({ queue: [...P().queue, id] });
  queue.sync();
  toast(t('toast.queueAdded'), 'success');
}

export function playNext(id) {
  const q = P().queue.filter(x => x !== id);
  q.splice(q.indexOf(P().currentId) + 1, 0, id);
  store.setPlayer({ queue: q });
  queue.sync();
  toast(t('toast.queueNext'), 'success');
}

export function clearQueue() {
  store.setPlayer({ queue: P().currentId ? [P().currentId] : [] });
  queue.sync(true);
}

/**
 * Принудительная синхронизация нативной очереди (force updateQueue).
 * Аддитивный контракт для services/renameService: после массового
 * переименования очередь в Store уже несёт новые id/URI — натив
 * должен заменить мёртвые ссылки без перезапуска текущего трека.
 * В html5-режиме и без текущего трека — no-op.
 */
export function syncQueue() { queue.sync(true); }

function nextIndex(auto) {
  const { queue: q, currentId, shuffle, repeat } = P();
  if (!q.length) return null;
  if (shuffle && q.length > 1) { let i; do { i = Math.floor(Math.random() * q.length); } while (q[i] === currentId); return i; }
  const i = q.indexOf(currentId);
  if (i + 1 < q.length) return i + 1;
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
  const { queue: q, currentId, position } = P();
  if (position > 3 || !q.length) { seek(0); return; }
  if (engine.queueMode) { engine.prev().catch(() => {}); return; }
  const i = q.indexOf(currentId);
  playTrack(q[(i - 1 + q.length) % q.length]);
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
  /* Перемотка — значимая точка: снимок сразу, без ожидания окна. */
  resume.flush('seek');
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
        if (tr) { prepareTrack(tr); meta.publish(tr); }
        console.log('[Player] ⏭ native track →', tr ? tr.title : e.id);
      },
      onPlayRequested: () => syncVisualizer(),
    });
    if (n) { engine = n; console.log('[Player] движок: OnyxPlayer (Media3, native)'); }
    else console.warn('[Player] OnyxPlayer недоступен — HTML5 fallback');
  }

  h5.audio.volume = P().volume;

  mediaSession.init({
    toggle: () => playPause(), next: () => next(), prev: () => prev(),
    seek: sec => seek(sec), stop: () => stopAll()
  });

  normalization.onGain(id => { if (id === P().currentId) applyVolume(); });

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
    if (!tr) { cache.invalidate(id); return; }
    cache.dropStale(id, cache.keyOf(tr));
  }, s => [s.library.tracks]);

  document.addEventListener('visibilitychange', syncVisualizer);
  window.addEventListener('onyx:perf', syncVisualizer);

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