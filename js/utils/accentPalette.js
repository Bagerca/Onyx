// js/utils/accentPalette.js
/* ============================================================
ONYX · Палитра адаптивного акцента из одного цвета — v2.
Чистая математика (поверх utils/color.js) + единственный
DOM-писатель скоуп-переменных (аналог helpers.paintRange).
· normalizeHex — строгая валидация #RGB/#RRGGBB;
· buildPalette — кламп яркости под режим темы;
· applyAccentVars(el, palette|null) — ставит/снимает ПЯТЬ
  инлайн-токенов на скоупе экрана (.pv-root / .col-detail /
  dialog очереди). --glow-accent ссылается на --accent-glow
  через var() — обновляется каскадом сам.
После записи шлёт window-событие 'onyx:accent'.

ИЗМЕНЕНО (ЯРКАЯ ДОМИНАНТА v2): кламп яркости переехал в HSL.
Прежняя линейная примесь белого/чёрного задикала L → хрома
падала, акцент выглядел пастельным. Теперь:
1) НАСЫЩЕННОСТЬ СНАЧАЛА: цветной источник (s ≥ NEUTRAL_S)
   получает мягкий пол SAT_MIN и лёгкий буст SAT_BOOST.
   Ахроматы (ручной серый) НЕ тонируются вовсе.
2) ЯРКОСТЬ ПОТОМ: L подбирается бинарным поиском по luminance
   (монотонна по L при фиксированных H/S) под пороги режима.
   Порядок «S → L» гарантирует, что финальный цвет УДОВЛЕТВОРЯЕТ
   порогу с финальной S.
3) NEON в dark — сдвиг L (+NEON_LIFT) при тех же H/S, а не
   третья порция белого.
Чернила on-accent — прежний порог INK_SWITCH_LUM по luminance
ФИНАЛЬНОГО цвета; альфы soft/glow прежние (аура не «кислотнее»).

ИЗМЕНЕНО (надёжность): parseStrict больше не полагается на
fallback parseColor для 'rgb(...)' — строка разбирается здесь и
при несовпадении даёт null (мусор не превращается в зелёный).
Контракт сохранён 1:1: ACCENT_VARS, normalizeHex, rgbToHex,
applyAccentVars, сигнатура и форма результата buildPalette.
Характер палитры тюнится КОНСТАНТАМИ ниже (одна точка правки).
============================================================ */
import { parseColor, rgb, rgba, luminance, rgbToHsl, hslToRgb } from './color.js';

export const ACCENT_VARS = ['--accent', '--accent-neon', '--on-accent', '--accent-soft', '--accent-glow'];

/* Пороги яркости (гамма-взвешенная luminance из utils/color.js). */
const DARK_MIN_LUM = 0.44;   // dark: акцент не темнее этого
const LIGHT_MAX_LUM = 0.34;  // light: акцент не светлее этого
const INK_SWITCH_LUM = 0.50; // выше — тёмные чернила на акценте, ниже — белые

/* Характер палитры: */
const NEUTRAL_S = 0.08;      // ниже — ахромат: НЕ тонируем (ручной серый)
const SAT_MIN = 0.45;        // пол насыщенности цветного источника
const SAT_BOOST = 1.15;      // лёгкий буст S перед клампом яркости
const NEON_LIFT = 0.10;      // dark-neon: сдвиг L вместо примеси белого
const LUMA_ITERS = 14;       // бинарный поиск L (точность ~1e-4)

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp255 = v => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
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

/** Строгий разбор: объект / hex / 'rgb(...)'. Мусор → null (не fallback). */
function parseStrict(input) {
  if (input && typeof input === 'object'
    && Number.isFinite(input.r) && Number.isFinite(input.g) && Number.isFinite(input.b)) {
    return { r: clamp255(input.r), g: clamp255(input.g), b: clamp255(input.b) };
  }
  const s = String(input || '').trim();
  const hex = normalizeHex(s);
  if (hex) return parseColor(hex);
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s);
  if (m) return { r: clamp255(+m[1]), g: clamp255(+m[2]), b: clamp255(+m[3]) };
  return null;
}

/**
 * Подбор L под порог яркости при фиксированных H/S.
 * luminance(hslToRgb(h,s,l)) монотонна по l — бинарный поиск
 * сходится за LUMA_ITERS. Возвращает ЛУЧШУЮ точку со стороны
 * выполнения порога (край 0/1 гарантирует существование).
 */
function fitLuminance(h, s, l0, light) {
  const target = light ? LIGHT_MAX_LUM : DARK_MIN_LUM;
  const at = l => {
    const c = hslToRgb({ h, s, l });
    return { c, lum: luminance(c) };
  };
  const start = at(l0);
  if (light ? start.lum <= target : start.lum >= target) {
    return { l: l0, rgb: start.c, lum: start.lum };
  }
  let lo = light ? 0 : l0;
  let hi = light ? l0 : 1;
  let bestL = light ? 0 : 1;
  let best = at(bestL);
  for (let i = 0; i < LUMA_ITERS; i++) {
    const mid = (lo + hi) / 2;
    const t = at(mid);
    const ok = light ? t.lum <= target : t.lum >= target;
    if (ok) {
      best = t; bestL = mid;
      if (light) lo = mid; else hi = mid;
    } else {
      if (light) hi = mid; else lo = mid;
    }
  }
  return { l: bestL, rgb: best.c, lum: best.lum };
}

/**
 * Палитра скоуп-токенов из одного цвета под режим темы.
 * @param {string|{r,g,b}} input hex / 'rgb(...)' / объект
 * @param {'dark'|'light'} mode
 * @returns {{accent,neon,onAccent,soft,glow,hex}|null} null — цвет не распознан
 */
export function buildPalette(input, mode = 'dark') {
  const c0 = parseStrict(input);
  if (!c0) return null;
  try {
    const light = mode === 'light';
    const hsl0 = rgbToHsl(c0);

    /* 1) Насыщение: цветной источник — пол + буст; ахромат — как есть. */
    const chromatic = hsl0.s >= NEUTRAL_S;
    const s = chromatic
      ? clamp01(Math.max(SAT_MIN, hsl0.s * SAT_BOOST))
      : hsl0.s;

    /* 2) Яркость: L под порог режима при уже финальной S. */
    const fit = fitLuminance(hsl0.h, s, hsl0.l, light);
    const c = fit.rgb;

    /* 3) Чернила — прежний порог по яркости ФИНАЛЬНОГО цвета. */
    const onAccent = fit.lum >= INK_SWITCH_LUM ? '#0A0A0B' : '#FFFFFF';

    /* Neon: в light не нужен (painter без аддитива), в dark —
       сдвиг L при тех же H/S (ядро дуг ярче, насыщенность жива). */
    const neon = light
      ? c
      : hslToRgb({ h: hsl0.h, s, l: clamp01(fit.l + NEON_LIFT) });

    return {
      accent: rgb(c),
      neon: rgb(neon),
      onAccent,
      soft: rgba(c, light ? 0.10 : 0.12),
      glow: rgba(c, light ? 0.22 : 0.35),
      hex: rgbToHex(c),
    };
  } catch (e) {
    console.warn('[Accent] buildPalette:', e && e.message);
    return null;
  }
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

// TODO: Future Enhancement — многоцветная аура из 2–3 доминант обложки
// (HSL-палитра v2 реализована; следующий шаг — несколько кластеров).
export default { ACCENT_VARS, normalizeHex, rgbToHex, buildPalette, applyAccentVars };