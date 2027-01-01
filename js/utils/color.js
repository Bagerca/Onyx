// js/utils/color.js
/* ============================================================
ONYX · Чистая цветовая математика (без DOM и без Store).
Разбор токена темы в числа, смешивание, осветление/затемнение,
сборка строк + HSL-конвертеры для конвейера цвета обложки.
Нужно всюду, где canvas рисует цветом темы: canvas не понимает
var(--accent), ему нужны конкретные компоненты.

КОНТРАКТ: parseColor никогда не бросает — при нераспознанном
значении возвращает ПЕРЕДАННЫЙ fallback (в том числе null).

ИЗМЕНЕНО:
1) HSL-крючок реализован: rgbToHsl({r,g,b}) → {h:0…360,s:0…1,l:0…1}
   и hslToRgb({h,s,l}) → {r,g,b} (целые, h заворачивается).
   Нужны гистограмме оттенков (backdrop/dominant v2) и клампу
   яркости с сохранением насыщения (accentPalette v2).
2) parseColor больше не подменяет переданный null дефолтным
   зелёным: строка `return fallback || FALLBACK` нарушала
   собственный контракт и ломала потребителей, которые проверяют
   результат на null (graph/palette, editor/colorZone). Дефолт
   применяется ТОЛЬКО когда аргумент не передан.
Прежние функции и их поведение для остальных вызовов не менялись.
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
  return fallback;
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

/* ---------- HSL ----------
Тон/насыщение/светлота отдельно от RGB: кламп яркости больше
не обязан «домывать» цвет белым/чёрным, а доминанта может
голосовать оттенками, не усредняя комплементарные цвета в грязь. */

/**
 * {r,g,b} (0…255) → {h: 0…360, s: 0…1, l: 0…1}.
 * Ахромат (s≈0) получает h=0 — потребитель проверяет s, не h.
 */
export function rgbToHsl(c) {
  const r = clamp01(c.r / 255);
  const g = clamp01(c.g / 255);
  const b = clamp01(c.b / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 1e-6) return { h: 0, s: 0, l };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

/**
 * {h,s,l} → {r,g,b} (целые 0…255). h заворачивается по кругу,
 * s/l клампятся. Яркость монотонна по l при фиксированных h/s —
 * на этом стоит бинарный поиск палитры.
 */
export function hslToRgb({ h, s, l }) {
  const hh = ((((Number(h) || 0) % 360) + 360) % 360) / 360;
  const ss = clamp01(s);
  const ll = clamp01(l);
  if (ss < 1e-6) {
    const v = clamp255(ll * 255);
    return { r: v, g: v, b: v };
  }
  const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
  const p = 2 * ll - q;
  const hue = t => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return {
    r: clamp255(hue(hh + 1 / 3) * 255),
    g: clamp255(hue(hh) * 255),
    b: clamp255(hue(hh - 1 / 3) * 255),
  };
}

// TODO: Future Enhancement — OKLCH (перцептивно равномерная яркость)
// поверх тех же чистых конвертеров, если понадобится точный контраст.
export default { parseColor, mix, lighten, darken, rgb, rgba, luminance, rgbToHsl, hslToRgb };