// js/components/spectrum/painter.js
/* ============================================================
ONYX · Покраска пульсирующей точки (чистые DOM-писатели).
Выделено из components/spectrum.js (партия D). Здесь только
запись transform/opacity по записям реестра — ни rAF, ни
признаков, ни подписок.
КАЧЕСТВО (перенесено дословно): слои свёрстаны в МАКСИМАЛЬНОМ
размере, драйвер анимирует scale СТРОГО ВНИЗ (0.26…1.0) —
апскейла растеризованной текстуры нет, кольцо и ядро резкие.
ГЕЙТЫ (перенесено дословно):
· запись только при реальном изменении (мемо rec.last);
· значения пишутся с !important — перебивают легаси-правила;
· .is-live включает will-change только на время анимации;
· покой: маленькая тусклая точка, кольца погашены;
· статика (eco-тир / reduced-motion): точка есть, движения нет.
Зависимости ИНЪЕКТИРУЮТСЯ драйвером: registry (актуальная карта
через all() на каждом кадре), waves (мутируется на месте),
getWaveCap / getGain / getTime. Обратных импортов фасада нет.
============================================================ */
import { saturate } from '../../services/pulseSignal.js';

const TAU = Math.PI * 2;
const CORE_REST = 0.40;          // размер ядра в покое (доля от максимума)
const WAVE_MIN = 0.26;           // кольцо рождается таким и растёт до 1.0
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/**
 * @param {Object} deps
 * @param {{all:()=>Map, }} deps.registry
 * @param {Array<{t:number,k:number}>} deps.waves
 * @param {()=>number} deps.getWaveCap
 * @param {()=>number} deps.getGain
 * @param {()=>number} deps.getTime
 */
export function createPainter({ registry, waves, getWaveCap, getGain, getTime }) {
  function writeCore(rec, scale) {
    if (Math.abs(scale - rec.last.core) < 0.003) return;
    rec.last.core = scale;
    rec.core.style.setProperty('transform', 'scale(' + scale.toFixed(3) + ')', 'important');
  }

  function writeHalo(rec, scale, alpha) {
    if (Math.abs(scale - rec.last.haloS) > 0.004) {
      rec.last.haloS = scale;
      rec.halo.style.setProperty('transform', 'scale(' + scale.toFixed(3) + ')', 'important');
    }
    if (Math.abs(alpha - rec.last.haloA) > 0.004) {
      rec.last.haloA = alpha;
      rec.halo.style.setProperty('opacity', alpha.toFixed(3), 'important');
    }
  }

  function writeWave(el, memo, scale, alpha) {
    if (Math.abs(scale - memo.s) > 0.004) {
      memo.s = scale;
      el.style.setProperty('transform', 'scale(' + scale.toFixed(3) + ')', 'important');
    }
    if (Math.abs(alpha - memo.a) > 0.004) {
      memo.a = alpha;
      el.style.setProperty('opacity', alpha.toFixed(3), 'important');
    }
  }

  function setLive(el, on) {
    if (el.classList.contains('is-live') === on) return;
    el.classList.toggle('is-live', on);
  }

  /** Покой: маленькая тусклая точка, колец нет, rAF не крутится. */
  function paintRest() {
    const nodes = registry.all();
    for (const [el, rec] of nodes) {
      if (!el.isConnected) { nodes.delete(el); continue; }
      el.dataset.playing = '0';
      el.classList.add('is-paused');
      setLive(el, false);
      writeCore(rec, CORE_REST);
      writeHalo(rec, 0.6, 0);
      for (let i = 0; i < rec.waves.length; i++) writeWave(rec.waves[i], rec.last.wave[i], WAVE_MIN, 0);
    }
  }

  /** Статика для eco-тира / reduced-motion: точка есть, движения нет. */
  function paintStatic(active) {
    const nodes = registry.all();
    for (const [el, rec] of nodes) {
      if (!el.isConnected) { nodes.delete(el); continue; }
      el.dataset.playing = active ? '1' : '0';
      el.classList.toggle('is-paused', !active);
      setLive(el, false);
      writeCore(rec, active ? 0.82 : CORE_REST);
      writeHalo(rec, 0.9, active ? 0.30 : 0);
      for (let i = 0; i < rec.waves.length; i++) writeWave(rec.waves[i], rec.last.wave[i], WAVE_MIN, 0);
    }
  }

  function paintLive(f, active) {
    const nodes = registry.all();
    const waveCap = getWaveCap();
    const time = getTime();
    const g = getGain();
    const B = saturate(f.bass * g);
    const L = saturate(f.level * g);
    const H = clamp(f.beat * g, 0, 1.3);
    /* Дыхание в такт + медленное «живое» колебание в тишине. */
    const dance = active ? 0.05 * Math.sin(f.phase * TAU) * (0.3 + L) : 0;
    const breath = active ? 0.03 * Math.sin(time * 0.9) * (1 - L) : 0;
    const core = active
      ? clamp(CORE_REST + B * 0.34 + H * 0.22 + dance + breath, 0.34, 1)
      : CORE_REST;
    const haloS = clamp(0.58 + L * 0.28 + B * 0.14, 0.5, 1);
    const haloA = active ? clamp(0.14 + B * 0.44 + H * 0.28, 0, 1) : 0;
    for (const [el, rec] of nodes) {
      if (!el.isConnected) { nodes.delete(el); continue; }
      const flag = active ? '1' : '0';
      if (el.dataset.playing !== flag) el.dataset.playing = flag;
      el.classList.toggle('is-paused', !active);
      setLive(el, active);
      writeCore(rec, core);
      writeHalo(rec, haloS, haloA);
      for (let i = 0; i < rec.waves.length; i++) {
        const w = waves[i];
        if (i >= waveCap || !w || w.t >= 1) {
          writeWave(rec.waves[i], rec.last.wave[i], WAVE_MIN, 0);
          continue;
        }
        const ease = 1 - Math.pow(1 - w.t, 2.2);           // быстрый старт, мягкий финиш
        const s = WAVE_MIN + ease * (1 - WAVE_MIN);        // 0.26 → 1.0, без апскейла
        const a = Math.pow(1 - w.t, 1.4) * (0.34 + 0.54 * w.k);
        writeWave(rec.waves[i], rec.last.wave[i], s, a);
      }
    }
  }

  return { paintRest, paintStatic, paintLive };
}

export default { createPainter };