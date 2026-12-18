// js/utils/accentPalette.js
/* ============================================================
ONYX · Палитра адаптивного акцента из одного цвета.
Чистая математика (поверх utils/color.js) + единственный
DOM-писатель скоуп-переменных (аналог helpers.paintRange).
· normalizeHex — строгая валидация #RGB/#RRGGBB (в отличие от
  parseColor, который молча отдаёт fallback на мусоре);
· buildPalette — кламп яркости под режим темы: тёмный цвет
  осветляется для dark, светлый затемняется для light, иначе
  кнопка play/текст на акценте нечитаемы;
· applyAccentVars(el, palette|null) — ставит/снимает ПЯТЬ
  инлайн-токенов на скоупе экрана (.pv-root / .col-detail /
  dialog очереди). --glow-accent в скинах ссылается на
  --accent-glow через var() — обновляется каскадом сам.
После записи шлёт window-событие 'onyx:accent' — canvas-пульс
обложки перечитывает палитру (CSS-потребители обновляются сами).
============================================================ */
import { parseColor, mix, rgb, rgba, luminance } from './color.js';

export const ACCENT_VARS = ['--accent', '--accent-neon', '--on-accent', '--accent-soft', '--accent-glow'];

/* Пороги яркости (гамма-взвешенная luminance из utils/color.js). */
const DARK_MIN_LUM = 0.46;   // dark: акцент не темнее этого (иначе сливается с фоном)
const LIGHT_MAX_LUM = 0.32;  // light: акцент не светлее этого (иначе сливается с белым)
const INK_SWITCH_LUM = 0.50; // выше — тёмные чернила на акценте, ниже — белые

const WHITE = { r: 255, g: 255, b: 255 };
const BLACK = { r: 0, g: 0, b: 0 };
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const hex2 = v => Math.round(clamp01(v / 255) * 255).toString(16).padStart(2, '0');

/** '#RGB' | '#RRGGBB' | 'RRGGBB' → '#RRGGBB' (uppercase) | null. */
export function normalizeHex(input) {
const s = String(input || '').trim().replace(/^#/, '');
if (/^[0-9a-f]{3}$/i.test(s)) {
return ('#' + s[0] + s[0] + s[1] + s[1] + s[2] + s[2]).toUpperCase();
}
if (/^[0-9a-f]{6}$/i.test(s)) return ('#' + s).toUpperCase();
return null;
}

/** {r,g,b} → '#RRGGBB'. */
export function rgbToHex(c) {
if (!c) return null;
return ('#' + hex2(c.r) + hex2(c.g) + hex2(c.b)).toUpperCase();
}

/** Строгий разбор: hex или 'rgb(...)' (выход dominantColor). Мусор → null. */
function parseStrict(input) {
if (input && typeof input === 'object' && Number.isFinite(input.r)) {
return { r: input.r, g: input.g, b: input.b };
}
const s = String(input || '').trim();
const hex = normalizeHex(s);
if (hex) return parseColor(hex, null);
if (/^rgba?\(/i.test(s)) return parseColor(s, null);
return null;
}

/**
* Палитра скоуп-токенов из одного цвета под режим темы.
* @param {string|{r,g,b}} input hex / 'rgb(...)' / объект
* @param {'dark'|'light'} mode
* @returns {{accent,neon,onAccent,soft,glow,hex}|null} null — цвет не распознан
*/
export function buildPalette(input, mode = 'dark') {
let c = parseStrict(input);
if (!c) return null;
const light = mode === 'light';
const lum = luminance(c);
/* Линейный кламп яркости: luminance(mix(c,X,k)) линейна по k,
   поэтому k решается точно, без итераций. Оттенок сохраняется. */
if (light) {
if (lum > LIGHT_MAX_LUM && lum > 0) c = mix(c, BLACK, clamp01(1 - LIGHT_MAX_LUM / lum));
} else {
if (lum < DARK_MIN_LUM) c = mix(c, WHITE, clamp01((DARK_MIN_LUM - lum) / Math.max(1e-6, 1 - lum)));
}
const finalLum = luminance(c);
const onAccent = finalLum >= INK_SWITCH_LUM ? '#0A0A0B' : '#FFFFFF';
/* В light неон не нужен (painter работает без аддитива),
   в dark — чуть более светлое ядро дуг. */
const neon = light ? c : mix(c, WHITE, 0.15);
return {
accent: rgb(c),
neon: rgb(neon),
onAccent,
soft: rgba(c, light ? 0.10 : 0.12),
glow: rgba(c, light ? 0.22 : 0.35),
hex: rgbToHex(c),
};
}

/**
* Поставить (palette) или снять (null) скоуп-акцент на элементе.
* Пишет только инлайн custom properties — CSS-классы не трогает.
*/
export function applyAccentVars(el, palette) {
if (!el || !el.style) return;
try {
if (!palette) {
for (const name of ACCENT_VARS) el.style.removeProperty(name);
} else {
el.style.setProperty('--accent', palette.accent);
el.style.setProperty('--accent-neon', palette.neon);
el.style.setProperty('--on-accent', palette.onAccent);
el.style.setProperty('--accent-soft', palette.soft);
el.style.setProperty('--accent-glow', palette.glow);
}
if (el.isConnected) window.dispatchEvent(new CustomEvent('onyx:accent'));
} catch (e) {
console.warn('[Accent] applyAccentVars:', e && e.message);
}
}

// TODO: Future Enhancement — HSL-палитра (насыщение/тон отдельно),
// многоцветная аура из 2–3 доминант обложки.
export default { ACCENT_VARS, normalizeHex, rgbToHex, buildPalette, applyAccentVars };