// js/components/player/html5Engine.js
/* ============================================================
ONYX · HTML5-движок: ОДИН <audio> на всё приложение.
Вынесено из components/player.js, поведение 1:1:
· preload='metadata'; timeupdate троттлится 250 мс → store.setPosition
  (отдельный канал позиции, экраны не перерисовываются);
· loadedmetadata: duration в Store, отложенный seek (pendingSeek),
  хук onReady() — фасад снимает флаг восстановления источника;
· play → playing:true + visualizer.resume(); pause → playing:false;
· ended / error → хуки фасада: политика восстановления и тосты
  живут в оркестраторе, движок только сообщает.
ВАЖНО: фабрика вызывается ровно один раз (на модуль-фасад).
Второй экземпляр Audio дал бы двойной звук и утечку графа
Web Audio (visualizer.attachAudio привязывается к этому элементу).
============================================================ */
import store from '../../store.js';
import visualizer from '../../services/visualizerService.js';

const TIME_TICK_MS = 250;

/**
 * @param {Object} hooks
 * @param {()=>void} hooks.onEnded
 * @param {(src:string)=>void} hooks.onError
 * @param {()=>void} hooks.onReady   loadedmetadata (после seek)
 */
export function createHtml5Engine({ onEnded = () => {}, onError = () => {}, onReady = () => {} } = {}) {
  const audio = new Audio();
  audio.preload = 'metadata';

  let pendingSeek = 0;
  let lastTimeTick = 0;

  const engine = {
    name: 'html5',
    load(url) { audio.src = url; audio.load(); },
    play() { return audio.play(); },
    pause() { audio.pause(); },
    seek(sec) { audio.currentTime = sec; },
    volume(v) { audio.volume = v; },
    stop() { audio.pause(); audio.removeAttribute('src'); try { audio.load(); } catch (_) { /* noop */ } },
  };

  audio.addEventListener('timeupdate', () => {
    const now = performance.now();
    if (now - lastTimeTick < TIME_TICK_MS) return;
    lastTimeTick = now;
    store.setPosition(audio.currentTime || 0, 0);
  });

  audio.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(audio.duration)) store.setPlayer({ duration: audio.duration });
    if (pendingSeek > 0) { try { audio.currentTime = pendingSeek; } catch (_) { /* noop */ } pendingSeek = 0; }
    try { onReady(); } catch (e) { console.warn('[Player] onReady', e && e.message); }
  });

  audio.addEventListener('play', () => { store.setPlayer({ playing: true }); visualizer.resume(); });
  audio.addEventListener('pause', () => store.setPlayer({ playing: false }));

  audio.addEventListener('ended', () => {
    try { onEnded(); } catch (e) { console.error('[Player] onEnded', e); }
  });

  /* error не всплывает — слушается на самом элементе. */
  audio.addEventListener('error', () => {
    const src = audio.getAttribute('src');
    if (!src) return;
    try { onError(src); } catch (e) { console.error('[Player] onError', e); }
  });

  return {
    engine,
    audio,
    setPendingSeek(sec) { pendingSeek = Number(sec) || 0; },
    currentSrc() { return audio.getAttribute('src'); },
  };
}

export default { createHtml5Engine };