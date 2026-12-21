// js/components/player/volume.js
/* ============================================================
ONYX · Политика громкости, нормализации и подготовки спектра.
Выделено из components/player.js (рефакторинг, партия C · шов 3):
фасад держал выбор движка, транспорт, очередь, восстановление И
громкость/спектр в одном файле. Здесь ТОЛЬКО три политики:
· applyVolume()    — громкость с учётом mute и нормализации;
· prepareTrack()   — тяжёлая подготовка по включённым настройкам
                     (warm нормализации + профиль спектра);
· syncVisualizer() — включение нативного Visualizer только когда
                     он нужен и экран видим.
ЗАВИСИМОСТИ ИНЪЕКТИРУЮТСЯ: getEngine() — текущий движок (фасад
меняет h5→native в init, поэтому берём в момент вызова).
store/visualizer/normalization/clamp импортируются напрямую
(листовые, обратных импортов фасада нет — циклов не возникает).
ПОВЕДЕНИЕ 1:1, ДОСЛОВНО:
· gain = normalize ? normalization.gainFor(currentId, target) : 1;
· volume = muted ? 0 : clamp(volume * gain, 0, 1);
· warm().then(applyVolume) — громкость пересчитывается после
  прогрева нормализации (движок к тому моменту может смениться);
· spectral-профиль считается только в html5 (!queueMode);
· Visualizer включается при spectrum!==false && !hidden && currentId.
============================================================ */
import store from '../../store.js';
import visualizer from '../../services/visualizerService.js';
import normalization from '../../services/normalizationService.js';
import { clamp } from '../../utils/helpers.js';

const P = () => store.get().player;
const S = () => store.get().settings;

/**
* @param {Object} deps
* @param {()=>Object} deps.getEngine
*/
export function createVolumePolicy({ getEngine }) {
  /* Спектр: включаем только когда он нужен и экран видим */
  function syncVisualizer() {
    const engine = getEngine();
    if (!engine.queueMode) return;
    const want = S().spectrum !== false && !document.hidden && !!P().currentId;
    engine.setVisualizer(want);
    if (engine.markVisualizerAsked) engine.markVisualizerAsked();
  }

  function applyVolume() {
    const engine = getEngine();
    const p = P(), s = S();
    const gain = s.normalize ? normalization.gainFor(p.currentId, s.normalizeTarget) : 1;
    engine.volume(p.muted ? 0 : clamp(p.volume * gain, 0, 1));
  }

  /* Тяжёлая подготовка — только по включённым настройкам */
  function prepareTrack(track) {
    const engine = getEngine();
    const s = S();
    if (s.normalize) normalization.warm(track).then(() => applyVolume()).catch(() => {});
    if (s.spectrum !== false && !engine.queueMode) visualizer.setTrack(track).catch(() => {});
  }

  return { syncVisualizer, applyVolume, prepareTrack };
}

export default { createVolumePolicy };