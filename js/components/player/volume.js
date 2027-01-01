// js/components/player/volume.js
/* ============================================================
ONYX · Политика громкости, нормализации и подготовки спектра.
· applyVolume()    — громкость с учётом mute и нормализации;
· prepareGain()    — уровень ДО первого сэмпла (бюджет ожидания);
· syncGain()       — мгновенная покраска при нативном переходе;
· prepareTrack()   — тяжёлая подготовка по настройкам;
· prefetch()       — предзагрузка уровня следующих треков;
· syncVisualizer() — нативный Visualizer только когда нужен.

ИЗМЕНЕНО (УРОВЕНЬ D — ГРОМКОСТЬ В ФОНЕ):
НАТИВНАЯ ветка больше НЕ домножает громкость на gain и НЕ шлёт
усиление. Она передаёт ПОЛЬЗОВАТЕЛЬСКУЮ громкость, а per-item
gain/boost уходят в натив вместе с payload очереди (queueSync) и
применяются САМИМ плеером в момент перехода. Это единственное, что
работает при замороженном WebView: JS в этот момент не исполняется,
а Media3 уходит по окну вперёд сам. Двойного ослабления нет.
WEB-ветка прежняя (уровень C): audio.volume умеет только ослаблять,
поэтому gain делится на cut ≤ 1 (engine.volume) и boost > 0 dB
(engine.loudness → GainNode + лимитер в графе визуализатора).

Мемоизация значений по движку сохранена: applyVolume зовётся часто,
мост дорогой. Смена движка (h5→native) сбрасывает мемо.
============================================================ */
import store from '../../store.js';
import visualizer from '../../services/visualizerService.js';
import normalization from '../../services/normalizationService.js';
import perf from '../../utils/perf.js';
import { clamp } from '../../utils/helpers.js';

const GAIN_BUDGET_MS = 120;
const PREFETCH_CAP = 6;
const SEEN_CAP = 240;
const BRIDGE_EPS = 0.004;

const P = () => store.get().player;
const S = () => store.get().settings;

/**
 * @param {Object} deps
 * @param {()=>Object} deps.getEngine
 */
export function createVolumePolicy({ getEngine }) {
  const queueIds = [];
  const seen = new Set();
  let running = false;

  let lastEngine = null, lastVol = -1, lastBoost = -1;

  async function drain() {
    if (running) return;
    running = true;
    try {
      while (queueIds.length) {
        if (!S().normalize) { queueIds.length = 0; break; }
        const id = queueIds.shift();
        const tr = store.findTrack(id);
        if (!tr) continue;
        try {
          /* Сначала дешёвый кэш: whole-file скан — только если уровня нет. */
          const hit = await normalization.prime(tr);
          if (!hit && !perf.isLow()) await normalization.warm(tr);
        } catch (e) {
          console.warn('[Player] prefetch gain:', tr.name, e && e.message);
        }
        if (id === P().currentId) applyVolume();
      }
    } finally {
      running = false;
    }
  }

  function prefetch(ids) {
    if (!S().normalize) return;
    const cur = P().currentId;
    for (const id of (ids || [])) {
      if (!id || id === cur || seen.has(id)) continue;
      if (seen.size > SEEN_CAP) seen.clear();
      seen.add(id);
      queueIds.push(id);
    }
    while (queueIds.length > PREFETCH_CAP) queueIds.shift();
    if (queueIds.length) drain();
  }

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

    if (engine !== lastEngine) { lastEngine = engine; lastVol = -1; lastBoost = -1; }

    /* НАТИВ: per-item gain/boost применяет сам плеер (данные очереди).
       Здесь только пользовательская громкость; mute = честный ноль. */
    if (engine.queueMode) {
      const vol = p.muted ? 0 : clamp(p.volume, 0, 1);
      if (Math.abs(vol - lastVol) > BRIDGE_EPS || lastVol < 0) {
        lastVol = vol;
        try { engine.volume(vol); } catch (e) { console.warn('[Player] volume', e && e.message); }
      }
      return;
    }

    /* WEB: ослабление в audio.volume, усиление в мастер-тракт. */
    const gain = s.normalize ? normalization.gainFor(p.currentId, s.normalizeTarget) : 1;
    const cut = Math.min(1, gain);
    const boost = gain > 1 ? 20 * Math.log10(gain) : 0;
    const vol = p.muted ? 0 : clamp(p.volume * cut, 0, 1);
    const boostDb = p.muted ? 0 : boost;

    if (Math.abs(vol - lastVol) > BRIDGE_EPS || lastVol < 0) {
      lastVol = vol;
      try { engine.volume(vol); } catch (e) { console.warn('[Player] volume', e && e.message); }
    }
    if (Math.abs(boostDb - lastBoost) > 0.05 || lastBoost < 0) {
      lastBoost = boostDb;
      if (typeof engine.loudness === 'function') {
        try { engine.loudness(boostDb); } catch (e) { console.warn('[Player] loudness', e && e.message); }
      }
    }
  }

  /** Уровень ДО первого сэмпла. Никогда не бросает и не держит звук. */
  async function prepareGain(track) {
    if (!S().normalize || !track) return;
    try {
      await normalization.ready(track, { timeoutMs: GAIN_BUDGET_MS });
    } catch (e) {
      console.warn('[Player] gain до старта не получен:', track && track.name, e && e.message);
    }
  }

  /**
   * Мгновенная покраска при смене трека нативом + добор из кэша.
   * prime шлёт onGain — фасад переотправит окно с новым уровнем.
   */
  function syncGain(track) {
    applyVolume();
    if (!S().normalize || !track) return;
    normalization.prime(track)
      .then(() => { if (P().currentId === track.id) applyVolume(); })
      .catch(() => {});
  }

  function prepareTrack(track) {
    const engine = getEngine();
    const s = S();
    if (s.normalize) normalization.warm(track).then(() => applyVolume()).catch(() => {});
    if (s.spectrum !== false && !engine.queueMode) visualizer.setTrack(track).catch(() => {});
  }

  return { syncVisualizer, applyVolume, prepareGain, syncGain, prepareTrack, prefetch };
}

export default { createVolumePolicy };