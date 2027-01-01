// js/components/player/html5Engine.js
/* ============================================================
ONYX · HTML5-движок: ОДИН <audio> на всё приложение.
Вынесено из components/player.js, поведение 1:1:
· preload='metadata'; timeupdate троттлится → store.setPosition;
· loadedmetadata: duration в Store, отложенный seek, хук onReady();
· play → playing:true + visualizer.resume(); pause → playing:false;
· ended / error → хуки фасада.

ИЗМЕНЕНО (уровень C): добавлен loudness(dB) — подъём громкости
сверх 100%. HTML5 audio.volume умеет только ослаблять, поэтому
усиление идёт в мастер-тракт Web Audio (GainNode + лимитер,
visualizerService.setMasterGain). Если графа ещё нет (спектр
выключен), он поднимается ЛЕНИВО только при реальном подъёме:
attachAudio сам проверяет, что AudioContext запущен, и не создаёт
MediaElementSource на приостановленном контексте (иначе звук ушёл
бы в тишину). stop() гасит подъём — он не переживает остановку.

ВАЖНО: фабрика вызывается ровно один раз (на модуль-фасад).
Второй экземпляр Audio дал бы двойной звук и утечку графа.
============================================================ */
import store from '../../store.js';
import visualizer from '../../services/visualizerService.js';
import perf from '../../utils/perf.js';

const FALLBACK_TICK_MS = 250;
const BOOST_EPS = 0.05;

/**
 * @param {Object} hooks
 * @param {()=>void} hooks.onEnded
 * @param {(src:string)=>void} hooks.onError
 * @param {()=>void} hooks.onReady
 */
export function createHtml5Engine({ onEnded = () => {}, onError = () => {}, onReady = () => {} } = {}) {
  const audio = new Audio();
  audio.preload = 'metadata';
  let pendingSeek = 0;
  let lastTimeTick = 0;
  let lastBoost = -1;
  let attachWarned = false;

  /** Подъём > 0 dB требует графа Web Audio; поднимаем его лениво. */
  function applyBoost(db) {
    const v = Math.max(0, Number(db) || 0);
    if (Math.abs(v - lastBoost) < BOOST_EPS) return;
    lastBoost = v;
    if (v > BOOST_EPS && !visualizer.context()) {
      visualizer.attachAudio(audio)
        .then(() => {
          visualizer.setMasterGain(v);
          const c = visualizer.context();
          if (!c || c.state !== 'running') {
            if (!attachWarned) {
              attachWarned = true;
              console.warn('[Player] подъём громкости недоступен: AudioContext не запущен (нужен жест пользователя)');
            }
          }
        })
        .catch(e => console.warn('[Player] мастер-тракт не поднялся:', e && e.message));
      return;
    }
    visualizer.setMasterGain(v);
  }

  const engine = {
    name: 'html5',
    load(url) { audio.src = url; audio.load(); },
    play() { return audio.play(); },
    pause() { audio.pause(); },
    seek(sec) { audio.currentTime = sec; },
    volume(v) { audio.volume = v; },
    loudness(db) { applyBoost(db); },
    stop() {
      audio.pause();
      audio.removeAttribute('src');
      try { audio.load(); } catch (_) { /* noop */ }
      applyBoost(0);
    },
  };

  audio.addEventListener('timeupdate', () => {
    const now = performance.now();
    const tickMs = perf.caps().positionTickMs || FALLBACK_TICK_MS;
    if (now - lastTimeTick < tickMs) return;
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