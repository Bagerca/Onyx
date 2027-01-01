// js/components/shaderTransition/effects.js
/* ============================================================
ONYX · Shader Image Transition · РЕЕСТР ЭФФЕКТОВ.
СГЕНЕРИРОВАНО scripts/shaders-build.mjs — ВРУЧНУЮ НЕ РЕДАКТИРОВАТЬ.
Источник правды: shaders/<id>/fragment.glsl + shaders/<id>/meta.json,
порядок — shaders/manifest.json. Скелет (преамбула GLSL, контракт
эффекта, фабрика реестра) — shaderTransition/core.js, пишется руками.
Правка эффекта: shaders/<id>/ → npm run shaders:build.
Новый эффект: папка с двумя файлами → сборка; движок, карточка
настроек и персист подхватывают его сами (реестр любой длины).
Проверка синхронности: npm run shaders:check.
============================================================ */
import { VERT, FRAG_HEAD, DEFAULT_EFFECT, NO_EFFECT, createRegistry } from './core.js';

/* --- liquid --- */
const LIQUID_BODY = `/* Жидкая волна (исходный эффект, поведение не менялось).
   front = uv.x + шум ∈ ~[-0.175, 1.175], окно ±0.28 → края чисты. */
void main() {
  float p = uProgress;
  float bell = uIntensity;
  vec2 uv = vUv;
  float n1 = liquidNoise(uv * 5.0 + vec2(uTime * 0.7, -uTime * 0.5));
  float n2 = liquidNoise(uv * 9.0 - vec2(uTime * 0.6, uTime * 0.4));
  vec2 warp = (vec2(n1, n2) - 0.5) * 0.22 * bell;
  float front = uv.x + (n1 - 0.5) * 0.35;
  float wave = smoothstep(p - 0.28, p + 0.28, front);
  float m = clamp(1.0 - wave, 0.0, 1.0);
  vec2 uvF = clamp(coverUv(uv + warp * (0.4 + 0.6 * m), uFromRes), 0.002, 0.998);
  vec2 uvT = clamp(coverUv(uv - warp * (0.4 + 0.6 * (1.0 - m)), uToRes), 0.002, 0.998);
  float ca = 0.012 * bell;
  vec3 fromC = vec3(
    texture2D(uFrom, uvF + vec2(ca, 0.0)).r,
    texture2D(uFrom, uvF).g,
    texture2D(uFrom, uvF - vec2(ca, 0.0)).b);
  vec3 toC = vec3(
    texture2D(uTo, uvT - vec2(ca, 0.0)).r,
    texture2D(uTo, uvT).g,
    texture2D(uTo, uvT + vec2(ca, 0.0)).b);
  vec3 col = mix(fromC, toC, m);
  float edge = 1.0 - abs(m * 2.0 - 1.0);
  col += vec3(0.06) * edge * bell;
  gl_FragColor = vec4(col, 1.0);
}`;

/* --- ripple --- */
const RIPPLE_BODY = `/* Круговая волна.
   front = r ∈ [0, 0.707], окно ±0.22: при p=-0.5 wave=1 (m=0),
   при p=1.5 wave=0 (m=1). Кольцо смещения затухает по гауссиане. */
void main() {
  float p = uProgress;
  float bell = uIntensity;
  vec2 uv = vUv;
  vec2 d = uv - 0.5;
  float r = length(d);
  vec2 dir = d / max(r, 0.0001);
  float wave = smoothstep(p - 0.22, p + 0.22, r);
  float m = clamp(1.0 - wave, 0.0, 1.0);
  float q = (r - p) * 6.0;
  float ring = exp(-q * q) * bell;
  vec2 off = dir * ring * 0.055;
  vec2 uvF = clamp(coverUv(uv + off, uFromRes), 0.002, 0.998);
  vec2 uvT = clamp(coverUv(uv - off, uToRes), 0.002, 0.998);
  float ca = 0.010 * ring;
  vec3 fromC = vec3(
    texture2D(uFrom, clamp(uvF + dir * ca, 0.002, 0.998)).r,
    texture2D(uFrom, uvF).g,
    texture2D(uFrom, clamp(uvF - dir * ca, 0.002, 0.998)).b);
  vec3 toC = vec3(
    texture2D(uTo, clamp(uvT - dir * ca, 0.002, 0.998)).r,
    texture2D(uTo, uvT).g,
    texture2D(uTo, clamp(uvT + dir * ca, 0.002, 0.998)).b);
  vec3 col = mix(fromC, toC, m);
  col += vec3(0.10, 0.13, 0.18) * ring * 0.85;
  gl_FragColor = vec4(col, 1.0);
}`;

/* --- swirl --- */
const SWIRL_BODY = `/* Вихрь.
   f = r * 1.30 ∈ [0, 0.919], окно ±0.26 → края чисты.
   Закрутка противоположная у from/to, амплитуда ∝ колоколу. */
void main() {
  float p = uProgress;
  float bell = uIntensity;
  vec2 uv = vUv;
  vec2 d = uv - 0.5;
  float r = length(d);
  float f = r * 1.30;
  float m = clamp(1.0 - smoothstep(p - 0.26, p + 0.26, f), 0.0, 1.0);
  float ang = bell * 2.35 * (1.0 - smoothstep(0.0, 0.72, r));
  vec2 uvF = clamp(coverUv(0.5 + rot2(ang) * d, uFromRes), 0.002, 0.998);
  vec2 uvT = clamp(coverUv(0.5 + rot2(-ang) * d, uToRes), 0.002, 0.998);
  float ca = 0.008 * bell;
  vec3 fromC = texture2D(uFrom, uvF).rgb;
  vec3 toC = texture2D(uTo, uvT).rgb;
  vec3 col = mix(fromC, toC, m);
  float edge = 1.0 - abs(m * 2.0 - 1.0);
  col += vec3(0.09, 0.07, 0.14) * edge * bell;
  col += vec3(0.05, 0.06, 0.10) * ca * 6.0 * edge;
  gl_FragColor = vec4(col, 1.0);
}`;

/* --- wipe --- */
const WIPE_BODY = `/* Световая шторка.
   front = uv.x + наклон ∈ [-0.09, 1.09], окно ±0.14 → края чисты.
   По шву — короткий световой залп и толчок пикселей. */
void main() {
  float p = uProgress;
  float bell = uIntensity;
  vec2 uv = vUv;
  float front = uv.x + (uv.y - 0.5) * 0.18;
  float m = clamp(1.0 - smoothstep(p - 0.14, p + 0.14, front), 0.0, 1.0);
  float q = (front - p) * 9.0;
  float seam = exp(-q * q) * bell;
  vec2 push = vec2(0.05 * seam, 0.0);
  vec2 uvF = clamp(coverUv(uv + push, uFromRes), 0.002, 0.998);
  vec2 uvT = clamp(coverUv(uv - push, uToRes), 0.002, 0.998);
  float ca = 0.014 * seam;
  vec3 fromC = vec3(
    texture2D(uFrom, clamp(uvF + vec2(ca, 0.0), 0.002, 0.998)).r,
    texture2D(uFrom, uvF).g,
    texture2D(uFrom, clamp(uvF - vec2(ca, 0.0), 0.002, 0.998)).b);
  vec3 toC = vec3(
    texture2D(uTo, clamp(uvT - vec2(ca, 0.0), 0.002, 0.998)).r,
    texture2D(uTo, uvT).g,
    texture2D(uTo, clamp(uvT + vec2(ca, 0.0), 0.002, 0.998)).b);
  vec3 col = mix(fromC, toC, m);
  col += vec3(0.55, 0.62, 0.78) * seam * 0.38;
  gl_FragColor = vec4(col, 1.0);
}`;

/* --- mosaic --- */
const MOSAIC_BODY = `/* Мозаика.
   Порог блока th ∈ [-0.30, 1.30], окно ±0.18: -0.5 < -0.48 и
   1.5 > 1.48 → на краях чисто. Крупность сетки ∝ колоколу, на
   краях bell=0 → sampleUv = uv (пикселизация исчезает полностью). */
void main() {
  float p = uProgress;
  float bell = uIntensity;
  vec2 uv = vUv;
  float cells = mix(96.0, 15.0, bell);
  vec2 grid = vec2(cells);
  vec2 cell = floor(uv * grid);
  vec2 cuv = (cell + 0.5) / grid;
  vec2 idn = (floor(uv * 16.0) + 0.5) / 16.0;
  float h = liquidNoise(idn * 11.0 + 3.7);
  float th = mix(-0.30, 1.30, h);
  float m = smoothstep(th - 0.18, th + 0.18, p);
  vec2 s = mix(uv, cuv, bell * 0.88);
  vec3 a = texture2D(uFrom, clamp(coverUv(s, uFromRes), 0.002, 0.998)).rgb;
  vec3 b = texture2D(uTo, clamp(coverUv(s, uToRes), 0.002, 0.998)).rgb;
  vec3 col = mix(a, b, m);
  vec2 f = fract(uv * grid);
  float d = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
  float edge = 1.0 - smoothstep(0.0, 0.07, d);
  col += vec3(0.10, 0.12, 0.17) * edge * bell * 0.55;
  gl_FragColor = vec4(col, 1.0);
}`;

/* --- glitch --- */
const GLITCH_BODY = `/* Помехи.
   f = uv.x*0.55 + шум*0.45 ∈ [0,1], окно ±0.24 → края чисты.
   Слайсы, RGB-сдвиг и скан-линии живут только под колоколом. */
void main() {
  float p = uProgress;
  float bell = uIntensity;
  vec2 uv = vUv;
  float rows = 26.0;
  float row = floor(uv.y * rows);
  float rn = liquidNoise(vec2(row * 0.37, floor(uTime * 11.0) * 0.13) + 1.3);
  float slice = (rn - 0.5) * 0.15 * bell;
  float jitter = step(0.74, rn) * (rn - 0.74) * 0.85 * bell;
  vec2 uvS = uv + vec2(slice + jitter, 0.0);
  float f = uv.x * 0.55 + rn * 0.45;
  float m = clamp(1.0 - smoothstep(p - 0.24, p + 0.24, f), 0.0, 1.0);
  float ca = 0.018 * bell;
  vec2 uvF = clamp(coverUv(uvS, uFromRes), 0.002, 0.998);
  vec2 uvT = clamp(coverUv(uvS, uToRes), 0.002, 0.998);
  vec3 a = vec3(
    texture2D(uFrom, clamp(uvF + vec2(ca, 0.0), 0.002, 0.998)).r,
    texture2D(uFrom, uvF).g,
    texture2D(uFrom, clamp(uvF - vec2(ca, 0.0), 0.002, 0.998)).b);
  vec3 b = vec3(
    texture2D(uTo, clamp(uvT - vec2(ca, 0.0), 0.002, 0.998)).r,
    texture2D(uTo, uvT).g,
    texture2D(uTo, clamp(uvT + vec2(ca, 0.0), 0.002, 0.998)).b);
  vec3 col = mix(a, b, m);
  col += vec3(0.05 * bell * sin(uv.y * 120.0 + uTime * 18.0));
  float flash = step(0.93, rn) * bell;
  col += vec3(0.16, 0.72, 0.86) * flash * 0.22;
  gl_FragColor = vec4(col, 1.0);
}`;

/* --- embers --- */
const EMBERS_BODY = `/* Тление.
   Порог по двухоктавному шуму th ∈ [-0.28, 1.28], окно ±0.10:
   -0.5 < -0.38 и 1.5 > 1.38 → края чисты. Кромка — горячий уголь. */
void main() {
  float p = uProgress;
  float bell = uIntensity;
  vec2 uv = vUv;
  float n = liquidNoise(uv * 4.5) * 0.65 + liquidNoise(uv * 11.0) * 0.35;
  float th = mix(-0.28, 1.28, n);
  float m = smoothstep(th - 0.10, th + 0.10, p);
  float edge = 1.0 - abs(m * 2.0 - 1.0);
  float heat = edge * bell;
  vec2 lift = vec2(0.0, -0.022 * heat);
  vec3 a = texture2D(uFrom, clamp(coverUv(uv + lift, uFromRes), 0.002, 0.998)).rgb;
  vec3 b = texture2D(uTo, clamp(coverUv(uv - lift, uToRes), 0.002, 0.998)).rgb;
  vec3 col = mix(a, b, m);
  col *= 1.0 - 0.20 * heat;
  vec3 ember = mix(vec3(1.0, 0.38, 0.08), vec3(1.0, 0.88, 0.52), edge);
  col += ember * heat * 0.60;
  gl_FragColor = vec4(col, 1.0);
}`;

/* --- blinds --- */
const BLINDS_BODY = `/* Жалюзи.
   Диагональные ламели. Порог th ∈ [-0.30, 1.12], окно ±0.16:
   -0.5 < -0.46 и 1.5 > 1.28 → края чисты. Сжатие ламели ∝ колоколу,
   на краях squeeze=1 → uvS = uv. */
void main() {
  float p = uProgress;
  float bell = uIntensity;
  vec2 uv = vUv;
  float slats = 9.0;
  vec2 axis = normalize(vec2(0.62, 0.40));
  float along = dot(uv, axis);
  float s = along * slats;
  float idx = floor(s);
  float local = fract(s);
  float maxS = slats * 1.3868;
  float delay = clamp(idx / maxS, 0.0, 1.0);
  float th = mix(-0.30, 1.12, delay);
  float m = smoothstep(th - 0.16, th + 0.16, p);
  float turn = 1.0 - abs(m * 2.0 - 1.0);
  float squeeze = 1.0 - 0.82 * bell * turn;
  float local2 = 0.5 + (local - 0.5) / max(squeeze, 0.18);
  vec2 uvS = uv + axis * ((local2 - local) / slats);
  vec3 a = texture2D(uFrom, clamp(coverUv(uvS, uFromRes), 0.002, 0.998)).rgb;
  vec3 b = texture2D(uTo, clamp(coverUv(uvS, uToRes), 0.002, 0.998)).rgb;
  vec3 col = mix(a, b, m);
  col *= 1.0 - 0.34 * bell * turn;
  float seam = (1.0 - smoothstep(0.0, 0.05, min(local, 1.0 - local))) * bell;
  col += vec3(0.34, 0.40, 0.52) * seam * 0.28;
  gl_FragColor = vec4(col, 1.0);
}`;

/* --- spiral --- */
const SPIRAL_BODY = `/* Спираль.
   Три спиральных рукава раскручиваются из центра и открывают новую
   обложку; выборка вращается навстречу, по фронту идёт цветной сдвиг.
   Ключ рукава fract(ang*ARMS + r*TWIST + p*SPIN + wob) непрерывен
   через шов atan: скачок равен целому ARMS, поэтому радиальной
   прорези на 180 градусах нет.
   Порог th в [-0.32, 1.32], окно ±0.16: -0.5 < -0.48 и 1.5 > 1.48
   → на краях кадра чистый from / чистый to (bell=0 снимает закрутку).
   dth/dp ≈ 0.66 < 1 — раскрытие монотонно, рукава не мигают назад. */
void main() {
  float p = uProgress;
  float bell = uIntensity;
  vec2 uv = vUv;
  vec2 d = uv - 0.5;
  float r = length(d);
  float ang = atan(d.y + 0.00001, d.x + 0.00001) / 6.2831853;
  float arms = 3.0;
  float twist = 2.6;
  float wob = (liquidNoise(uv * 6.0 + vec2(uTime * 0.35, -uTime * 0.25)) - 0.5) * 0.10 * bell;
  float key = fract(ang * arms + r * twist + p * 0.65 + wob);
  float rr = clamp(r * 1.4142, 0.0, 1.0);
  float th = mix(-0.32, 1.32, 0.62 * key + 0.38 * rr);
  float m = smoothstep(th - 0.16, th + 0.16, p);
  float edge = 1.0 - abs(m * 2.0 - 1.0);
  float spin = bell * 2.45 * (1.0 - smoothstep(0.0, 0.74, r));
  vec2 tdir = normalize(vec2(-d.y, d.x) + vec2(0.0001, 0.0001));
  float pull = bell * 0.05 * edge;
  vec2 dF = rot2(spin) * d * (1.0 + 0.05 * bell) + tdir * pull;
  vec2 dT = rot2(-spin) * d * (1.0 - 0.04 * bell) - tdir * pull;
  vec2 uvF = clamp(coverUv(0.5 + dF, uFromRes), 0.002, 0.998);
  vec2 uvT = clamp(coverUv(0.5 + dT, uToRes), 0.002, 0.998);
  float ca = 0.011 * bell * edge;
  vec3 fromC = vec3(
    texture2D(uFrom, clamp(uvF + tdir * ca, 0.002, 0.998)).r,
    texture2D(uFrom, uvF).g,
    texture2D(uFrom, clamp(uvF - tdir * ca, 0.002, 0.998)).b);
  vec3 toC = vec3(
    texture2D(uTo, clamp(uvT - tdir * ca, 0.002, 0.998)).r,
    texture2D(uTo, uvT).g,
    texture2D(uTo, clamp(uvT + tdir * ca, 0.002, 0.998)).b);
  vec3 col = mix(fromC, toC, m);
  col += vec3(0.40, 0.52, 0.86) * edge * bell * 0.34;
  float core = exp(-r * r * 26.0) * bell;
  col += vec3(0.30, 0.38, 0.62) * core * 0.30;
  gl_FragColor = vec4(col, 1.0);
}`;

export const SHADER_EFFECTS = {
  liquid: { labelKey: 'coverFx.effect.liquid', descKey: 'coverFx.effect.liquidDesc', icon: 'wave', duration: 680, fragment: LIQUID_BODY },
  ripple: { labelKey: 'coverFx.effect.ripple', descKey: 'coverFx.effect.rippleDesc', icon: 'locate', duration: 720, fragment: RIPPLE_BODY },
  swirl: { labelKey: 'coverFx.effect.swirl', descKey: 'coverFx.effect.swirlDesc', icon: 'refresh', duration: 760, fragment: SWIRL_BODY },
  wipe: { labelKey: 'coverFx.effect.wipe', descKey: 'coverFx.effect.wipeDesc', icon: 'chevronRight', duration: 620, fragment: WIPE_BODY },
  mosaic: { labelKey: 'coverFx.effect.mosaic', descKey: 'coverFx.effect.mosaicDesc', icon: 'grid', duration: 700, fragment: MOSAIC_BODY },
  glitch: { labelKey: 'coverFx.effect.glitch', descKey: 'coverFx.effect.glitchDesc', icon: 'shuffle', duration: 560, fragment: GLITCH_BODY },
  embers: { labelKey: 'coverFx.effect.embers', descKey: 'coverFx.effect.embersDesc', icon: 'sparkle', duration: 820, fragment: EMBERS_BODY },
  blinds: { labelKey: 'coverFx.effect.blinds', descKey: 'coverFx.effect.blindsDesc', icon: 'queue', duration: 700, fragment: BLINDS_BODY },
  spiral: { labelKey: 'coverFx.effect.spiral', descKey: 'coverFx.effect.spiralDesc', icon: 'disc', duration: 780, fragment: SPIRAL_BODY },
};

/* Привязка к скелету: контракт lookup-функций прежний (1:1). */
const registry = createRegistry(SHADER_EFFECTS);
export const effectMeta = registry.effectMeta;
export const selectableEffects = registry.selectableEffects;
export const isSelectable = registry.isSelectable;

export { VERT, FRAG_HEAD, DEFAULT_EFFECT, NO_EFFECT };

export default {
  DEFAULT_EFFECT, NO_EFFECT, VERT, FRAG_HEAD, SHADER_EFFECTS,
  effectMeta, selectableEffects, isSelectable,
};
