// js/utils/color.js
/* ============================================================
ONYX · Чистая цветовая математика (без DOM и без Store).
Вынесено из components/coverPulse.js: разбор токена темы в
числа, смешивание, осветление/затемнение, сборка строк.
Нужно всюду, где canvas рисует цветом темы: canvas не понимает
var(--accent), ему нужны конкретные компоненты.
Контракт: parseColor никогда не бросает — при нераспознанном
значении возвращает переданный fallback.
============================================================ */

const WHITE = { r: 255, g: 255, b: 255 };
const BLACK = { r: 0, g: 0, b: 0 };
const FALLBACK = { r: 57, g: 255, b: 20 };

const clamp255 = v => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * '#rgb' | '#rrggbb' | 'rgb(...)' | 'rgba(...)' → {r,g,b}.
 * Альфа игнорируется намеренно: цвет токена берём как тон,
 * прозрачность задаёт потребитель отдельно.
 */
export function parseColor(str, fallback = FALLBACK) {
  const s = String(str || '').trim();
  let m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) {
    const h = m[1];
    return {
      r: parseInt(h[0] + h[0], 16),
      g: parseInt(h[1] + h[1], 16),
      b: parseInt(h[2] + h[2], 16),
    };
  }
  m = /^#([0-9a-f]{6})$/i.exec(s);
  if (m) {
    const n = parseInt(m[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  m = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s);
  if (m) return { r: clamp255(+m[1]), g: clamp255(+m[2]), b: clamp255(+m[3]) };
  return fallback || FALLBACK;
}

/** Линейная смесь двух цветов, k = 0…1 (доля b). */
export function mix(a, b, k) {
  const t = clamp01(k);
  return {
    r: clamp255(a.r + (b.r - a.r) * t),
    g: clamp255(a.g + (b.g - a.g) * t),
    b: clamp255(a.b + (b.b - a.b) * t),
  };
}

export function lighten(c, k) { return mix(c, WHITE, k); }
export function darken(c, k) { return mix(c, BLACK, k); }

export function rgb(c) { return 'rgb(' + c.r + ',' + c.g + ',' + c.b + ')'; }
export function rgba(c, a) {
  return 'rgba(' + c.r + ',' + c.g + ',' + c.b + ',' + clamp01(a).toFixed(3) + ')';
}

/** Относительная яркость 0…1 (для выбора контрастного слоя). */
export function luminance(c) {
  return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
}

// TODO: Future Enhancement — HSL-разбор для палитры из доминанты обложки.
export default { parseColor, mix, lighten, darken, rgb, rgba, luminance };