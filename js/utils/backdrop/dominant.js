// js/utils/backdrop/dominant.js
/* ============================================================
ONYX · Доминантный цвет картинки (чистая функция).
Выделено из utils/backdrop.js. Потребители: аура фона
(components/backdropLayers), акцент экрана
(components/screenAccent), авто-цвет трека
(services/trackColorService).
Правило прежнее: даунскейл 8×8, вес у насыщенных пикселей,
почти чёрное и почти белое отбрасывается. Возврат — строка
'rgb(r, g, b)' либо null (монохром/пусто → честный нейтральный).
Никогда не бросает: onerror и исключения дают null.
ИЗМЕНЕНО (партия U2): LRU-мемо по URL (cap 160, как hexCache
screenAccent). Кэшируется PROMISE — параллельные вызовы для одного
url (аура фона + акцент экрана) делят один декод, а не два.
null тоже кэшируется (монохром/отказ): вызывающий при retry создаёт
НОВЫЙ objectURL, поэтому устаревший ключ не переиспользуется.
Кэш хранит только строки/числа — блобов не держит, утечек нет.
============================================================ */
import { makeCanvas } from '../image.js';

const CACHE_CAP = 160;
const cache = new Map();   // url → Promise<string|null>

function compute(url) {
  return new Promise(resolve => {
    const im = new Image();
    im.decoding = 'async';
    im.onload = () => {
      try {
        const c = makeCanvas(8, 8);
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(im, 0, 0, 8, 8);
        const d = ctx.getImageData(0, 0, 8, 8).data;
        let r = 0, g = 0, b = 0, w = 0;
        for (let i = 0; i < d.length; i += 4) {
          const R = d[i], G = d[i + 1], B = d[i + 2];
          const max = Math.max(R, G, B), min = Math.min(R, G, B);
          const sat = max ? (max - min) / max : 0;
          const lum = (R + G + B) / 765;
          if (lum < 0.06 || lum > 0.97) continue;
          const weight = 0.25 + sat * 1.75;
          r += R * weight; g += G * weight; b += B * weight; w += weight;
        }
        if (!w) return resolve(null);
        resolve('rgb(' + Math.round(r / w) + ', ' + Math.round(g / w) + ', ' + Math.round(b / w) + ')');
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
// TODO: Future Enhancement — палитра из 2–3 доминант для многоцветной ауры.
export default { dominantColor };