// js/utils/backdrop/dominant.js
/* ============================================================
ONYX · Доминантный цвет картинки — v2 (гистограмма оттенков).
Потребители: аура фона (components/backdropLayers), акцент
экрана (components/screenAccent), авто-цвет трека
(services/trackColorService). КОНТРАКТ НЕ ИЗМЕНИЛСЯ:
dominantColor(url) → Promise<'rgb(r, g, b)'|null>, LRU-кэш
ПРОМИСОВ по url (cap 160) — параллельные вызовы делят один
декод; null (монохром/отказ) тоже кэшируется. Никогда не бросает.

ПОЧЕМУ ЦВЕТА БЫЛИ ТУСКЛЫМИ: прежний алгоритм считал взвешенное
среднее RGB по ВСЕМ пикселям 8×8. Комплементарные обложки
(оранжевый+бирюза) усреднялись в грязно-серый, серый фон тянул
яркий акцент к мутности, маленький логотип тонул. Теперь:
· сэмпл 32×32 (одна getImageData, ~1 КБ пикселей);
· каждый пиксель → HSL; почти чёрное/белое и серые (s < SAT_MIN)
  в голосовании НЕ участвуют — JPEG-шум серых обложек не даёт
  случайного оттенка;
· вес = s² × предпочтение средней светлоты: яркие пиксели
  доминируют над фоном;
· гистограмма оттенков 24 корзины × 15°; пик ищется по
  СГЛАЖЕННОЙ гистограмме (соседи половинным весом), соседние
  корзины сливаются в кластер (±3 корзины, порог 20% пика) —
  оттенок на границе корзины не режется, переход 359°→0° честный;
· внутри кластера — взвешенное среднее в HSL: тон по круговой
  средней (sin/cos), S и L отдельно. Комплементарные цвета БОЛЬШЕ
  НЕ усредняются в грязь — голосует только победивший кластер;
· мягкий пол насыщенности результата S_OUT_MIN: приглушённый,
  но настоящий цвет обложки читается как цветной;
· суммарный вес < WEIGHT_FLOOR → null (честный нейтральный
  графит Adaptive-темы, инвариант сохранён).
Версия алгоритма для сайдкара — services/colors/algo.js (COLOR_ALGO).
============================================================ */
import { makeCanvas } from '../image.js';
import { rgbToHsl, hslToRgb } from '../color.js';

const SAMPLE = 32;          // сторона сэмпла (одна getImageData)
const BINS = 24;            // корзин оттенков (по 15°)
const BIN_DEG = 360 / BINS;
const SAT_MIN = 0.12;       // ниже — серый пиксель, не голосует
const L_MIN = 0.06;         // почти чёрное не голосует
const L_MAX = 0.97;         // почти белое не голосует
const S_OUT_MIN = 0.20;     // пол насыщенности результата
const CLUSTER_EDGE = 0.20;  // доля веса пика для включения соседа
const CLUSTER_SPAN = 3;     // макс. расширение кластера ±45°
const WEIGHT_FLOOR = 4;     // меньше — монохром/шум → null
const CACHE_CAP = 160;

const cache = new Map();    // url → Promise<string|null>

function compute(url) {
  return new Promise(resolve => {
    const im = new Image();
    im.decoding = 'async';
    im.onload = () => {
      try {
        const c = makeCanvas(SAMPLE, SAMPLE);
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.imageSmoothingEnabled = true;
        try { ctx.imageSmoothingQuality = 'high'; } catch (_) { /* noop */ }
        ctx.drawImage(im, 0, 0, SAMPLE, SAMPLE);
        const d = ctx.getImageData(0, 0, SAMPLE, SAMPLE).data;
        const n = d.length >> 2;

        /* Проход 1: голосование оттенками. Данные пикселя кладём
           в типизированные массивы — второй проход без повторных
           конверсий и без аллокаций объектов на пиксель. */
        const pxBin = new Int16Array(n).fill(-1);
        const pxW = new Float32Array(n);
        const pxH = new Float32Array(n);
        const pxS = new Float32Array(n);
        const pxL = new Float32Array(n);
        const bins = new Float64Array(BINS);
        let total = 0;

        for (let i = 0; i < n; i++) {
          const o = i * 4;
          if (d[o + 3] < 128) continue;   // прозрачный пиксель PNG
          const hsl = rgbToHsl({ r: d[o], g: d[o + 1], b: d[o + 2] });
          if (hsl.l < L_MIN || hsl.l > L_MAX || hsl.s < SAT_MIN) continue;
          const mid = 1 - Math.abs(2 * hsl.l - 1);
          const w = hsl.s * hsl.s * (0.4 + 0.6 * mid);
          const bin = Math.min(BINS - 1, Math.floor(hsl.h / BIN_DEG));
          pxBin[i] = bin;
          pxW[i] = w;
          pxH[i] = hsl.h;
          pxS[i] = hsl.s;
          pxL[i] = hsl.l;
          bins[bin] += w;
          total += w;
        }

        if (total < WEIGHT_FLOOR) { resolve(null); return; }

        /* Пик по сглаженной гистограмме: граница корзины не режет
           оттенок, соседние корзины поддерживают друг друга. */
        const smooth = new Float64Array(BINS);
        let best = -1, peak = 0;
        for (let b = 0; b < BINS; b++) {
          smooth[b] = bins[b] + 0.5 * (bins[(b + BINS - 1) % BINS] + bins[(b + 1) % BINS]);
          if (smooth[b] > best) { best = smooth[b]; peak = b; }
        }

        /* Кластер: пик + соседние корзины, пока их вес ≥ порога.
           Кольцевой обход — кластер через 0° собирается целиком. */
        const inCluster = new Uint8Array(BINS);
        inCluster[peak] = 1;
        const edge = Math.max(bins[peak], smooth[peak] * 0.5) * CLUSTER_EDGE;
        for (let dir = -1; dir <= 1; dir += 2) {
          for (let k = 1; k <= CLUSTER_SPAN; k++) {
            const b = (peak + dir * k + BINS * 4) % BINS;
            if (bins[b] <= 0 || bins[b] < edge) break;
            inCluster[b] = 1;
          }
        }

        /* Проход 2: среднее ТОЛЬКО своих пикселей. Тон — круговая
           средняя (комплементарные корзины сюда не попадают). */
        let wSum = 0, wSin = 0, wCos = 0, wS = 0, wL = 0;
        for (let i = 0; i < n; i++) {
          const b = pxBin[i];
          if (b < 0 || !inCluster[b]) continue;
          const w = pxW[i];
          const rad = pxH[i] * Math.PI / 180;
          wSum += w;
          wSin += w * Math.sin(rad);
          wCos += w * Math.cos(rad);
          wS += w * pxS[i];
          wL += w * pxL[i];
        }
        if (wSum <= 0) { resolve(null); return; }

        let h = Math.atan2(wSin, wCos) * 180 / Math.PI;
        if (h < 0) h += 360;
        const s = Math.min(1, Math.max(S_OUT_MIN, wS / wSum));
        const l = Math.min(L_MAX, Math.max(L_MIN, wL / wSum));
        const out = hslToRgb({ h, s, l });

        console.debug('[Backdrop] доминанта v2: hue=' + Math.round(h) +
          '° sat=' + s.toFixed(2) + ' доля кластера=' + (wSum / total).toFixed(2));
        resolve('rgb(' + out.r + ', ' + out.g + ', ' + out.b + ')');
      } catch (e) {
        console.warn('[Backdrop] доминантный цвет не посчитан:', e && e.message);
        resolve(null);
      }
    };
    im.onerror = () => resolve(null);
    im.src = url;
  });
}

/** @param {string} url @returns {Promise<string|null>} 'rgb(...)' | null */
export function dominantColor(url) {
  if (!url) return Promise.resolve(null);
  const hit = cache.get(url);
  if (hit) {
    cache.delete(url);
    cache.set(url, hit);   // LRU-touch
    return hit;
  }
  const job = compute(url);
  cache.set(url, job);
  while (cache.size > CACHE_CAP) cache.delete(cache.keys().next().value);
  return job;
}

console.log('[Backdrop] доминанта v2: сэмпл 32×32, гистограмма 24×15°, кластерное среднее H/S/L, монохром → null');

// TODO: Future Enhancement — палитра из 2–3 доминант для многоцветной ауры.
export default { dominantColor };