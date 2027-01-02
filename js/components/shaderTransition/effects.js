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

/* --- glitch --- */
const GLITCH_BODY = `/* Помехи v2 — цифровой срыв сигнала.
Макроблоки кодека (ранний показ / залипание / инверсия), кики
строк, срыв цветности BGR, катящаяся полоса трекинга со снегом
и постеризацией, RGB-сдвиг и статик у фронта, CRT-скан-линии,
редкие кадры-вспышки синхронизации.
Фронт f = uv.x*0.60 + rn*0.40 ∈ [0,1], окно ±0.16:
при p=-0.5 верхняя кромка -0.34 < 0 → m=0 (чистый from),
при p=1.5 нижняя кромка 1.34 > 1 → m=1 (чистый to).
ВСЕ искажения и подмеси умножены на колокол bell (0 на краях),
включая block-override через max/min — протокол мгновенной
подмены img в player/coverImage.js не нарушен.
Время квантовано (12 кадров/с): помехи ступенчатые, цифровые.
mediump: аргументы hash/noise ≤ ~15 (сиды ограничены mod). */
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
/* Дискретное время помех и малые сиды (mod держит аргументы hash). */
float tq = floor(uTime * 12.0);
vec2 ts = vec2(mod(tq, 7.0), mod(tq + 3.0, 5.0));
/* Тонкие строки разрыва и макроблоки кодека. */
float row = floor(uv.y * 34.0);
float rn = liquidNoise(vec2(row * 0.31, tq * 0.19) + 1.3);
vec2 bid = floor(uv * vec2(11.0, 8.0));
float bn = hash21(bid * 0.43 + ts * 0.91 + 4.7);
/* Редкие строки дёргаются далеко — разрыв трекинга. */
float kick = step(0.78, rn) * (rn - 0.78) * 1.6 * bell;
float slice = (rn - 0.5) * 0.14 * bell;
/* Катящаяся полоса трекинга (VHS): центр ползёт сверху вниз. */
float bandY = 1.08 - fract(uTime * 0.85 + 0.12) * 1.16;
float by = (uv.y - bandY) * 8.0;
float band = exp(-by * by) * bell;
/* Рваный фронт: строки переключаются вразнобой. */
float f = uv.x * 0.60 + rn * 0.40;
float m = clamp(1.0 - smoothstep(p - 0.16, p + 0.16, f), 0.0, 1.0);
float edge = 1.0 - abs(m * 2.0 - 1.0);
/* Макроблоки: часть показывает новый кадр раньше, часть залипает
на старом; на краях bell=0 → max/min ничего не меняют. */
m = max(m, step(0.88, bn) * bell);
m = min(m, 1.0 - (1.0 - step(0.05, bn)) * bell);
/* Смещение выборки: слайсы + направленные кики + волна в полосе. */
float warp = slice + kick * sign(rn - 0.86)
+ band * 0.085 * sin(uv.y * 78.0 + uTime * 26.0);
vec2 uvS = uv + vec2(warp, 0.0);
/* RGB-сдвиг: базовый + кики + концентрация у фронта. */
float ca = bell * (0.010 + 0.014 * edge) + 0.030 * kick;
vec2 off = vec2(ca, 0.0);
vec2 uvF = clamp(coverUv(uvS, uFromRes), 0.002, 0.998);
vec2 uvT = clamp(coverUv(uvS, uToRes), 0.002, 0.998);
vec3 a = vec3(
texture2D(uFrom, clamp(uvF + off, 0.002, 0.998)).r,
texture2D(uFrom, uvF).g,
texture2D(uFrom, clamp(uvF - off, 0.002, 0.998)).b);
vec3 b = vec3(
texture2D(uTo, clamp(uvT - off, 0.002, 0.998)).r,
texture2D(uTo, uvT).g,
texture2D(uTo, clamp(uvT + off, 0.002, 0.998)).b);
vec3 col = mix(a, b, m);
/* Срыв цветности на редких строках: каналы BGR. */
col = mix(col, col.bgr, step(0.92, rn) * bell * 0.85);
/* Полоса трекинга: квантованный сигнал + подъём яркости. */
vec3 quant = floor(col * 5.0 + 0.5) / 5.0;
col = mix(col, quant, band * 0.65);
col += vec3(0.10, 0.12, 0.16) * band;
/* Инверсные макроблоки — редкий datamosh поверх ранних блоков. */
float inv = step(0.955, bn) * bell;
col = mix(col, vec3(1.0) - col, inv * 0.7);
/* CRT-скан-линии: множитель, не серая вуаль. */
float scan = 0.5 + 0.5 * sin(uv.y * 126.0 - uTime * 6.0);
col *= 1.0 - 0.12 * bell * scan;
/* Снег: зернистый статик, гуще у фронта и в полосе. */
float snow = hash21(floor(uv * 46.0) * 0.13 + ts * 0.97 + 2.9);
col += (snow - 0.5) * bell * (0.05 + 0.16 * edge + 0.22 * band);
/* Редкие кадры-вспышки: сигнал пытается синхронизироваться. */
float fs = hash21(vec2(mod(tq, 7.0) * 1.31, mod(tq, 5.0) * 1.73) + 2.9);
float flash = step(0.86, fs) * bell;
col += vec3(0.13, 0.17, 0.21) * flash * (0.4 + 0.6 * edge);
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

/* --- inkBrush --- */
const INKBRUSH_BODY = `/* Чернильная кисть v3 — ОДИН непрерывный мазок вместо трёх полос.
Прежняя версия делила холст на три сектора (floor по поперечной
координате) и давала каждому свой порог: на стыках читались прямые
диагональные разрезы, как у жалюзи, а не у кисти. Теперь фронт один
и непрерывный: положение вдоль мазка + шум трёх масштабов (крупная
волна, средние пятна, тонкие ворсинки). Ворсинки считает strand() —
сглаженная интерполяция хэшей с завёрткой координаты, поэтому
частота любая, а аргументы остаются малыми.
Кисть живая: нажим сильнее в середине, сухие волоски рвут кромку,
впереди идёт тёплый влажный ореол (бумага намокает), по краю
собирается тёмный пигмент, у фронта летят брызги. Стиль — тушь:
сине-чёрные тени на тёплой бумаге, зерно и разводы, без
постеризации (она давала мультяшные ступени).
Края: key в [0,1] -> th в [-0.30,1.30], окно 0.10; -0.5 < -0.40 и
1.5 > 1.40 -> чистый from / чистый to. Все искажения и подмеси
умножены на колокол bell (0 на краях) — протокол мгновенной
подмены img в player/coverImage.js не нарушен.
mediump: аргументы хэшей и шума не выше ~8. */

float strand(float x, float seed) {
float w = mod(x, 37.0);
float i = floor(w);
float f = fract(w);
f = f * f * (3.0 - 2.0 * f);
float a = hash21(vec2(i * 0.21, seed));
float b = hash21(vec2(mod(i + 1.0, 37.0) * 0.21, seed));
return mix(a, b, f);
}

void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;

/* Ось мазка — диагональ; along и across нормированы в [0,1]. */
vec2 dir = normalize(vec2(1.0, -1.0));
vec2 perp = vec2(-dir.y, dir.x);
float along = (dot(uv, dir) + 0.70711) * 0.70711;
float across = dot(uv, perp) * 0.70711;

/* Нажим кисти: в середине прохода сильнее, у краёв слабее. */
float press = 0.55 + 0.45 * sin(across * 3.14159);

float wob = liquidNoise(vec2(across * 3.0, along * 1.5) + 0.9) - 0.5;
float clump = liquidNoise(vec2(across * 6.0, along * 2.0) + 1.7) - 0.5;
float hair = strand(across * 64.0, 2.3) - 0.5;
float hair2 = strand(across * 26.0, 5.1) - 0.5;

/* Единое поле порога: непрерывное, без секторов и стыков. */
float key = clamp(0.12 + along * 0.76
+ wob * 0.150 * press
+ clump * 0.105
+ hair * 0.045
+ hair2 * 0.030, 0.0, 1.0);

float th = mix(-0.30, 1.30, key);
float m = smoothstep(th - 0.10, th + 0.10, p);

/* Сухая кисть: проплешины только у самой кромки, не по всему холсту. */
float dry = smoothstep(0.52, 0.92, strand(across * 48.0, 6.7));
float band = 1.0 - smoothstep(0.0, 0.42, abs(m - 0.38));
m = clamp(m - dry * band * bell * 0.38, 0.0, 1.0);

/* Краску тянет вдоль мазка, ворсинки дают полосатый сдвиг. */
float drag = (hair * 0.055 + clump * 0.030 + hair2 * 0.020) * press;
vec2 off = dir * drag * bell;

vec3 fromC = texture2D(uFrom, clamp(coverUv(uv + off, uFromRes), 0.002, 0.998)).rgb;
vec3 toC = texture2D(uTo, clamp(coverUv(uv - off, uToRes), 0.002, 0.998)).rgb;
vec3 col = mix(fromC, toC, m);

/* Влажный ореол впереди фронта: бумага темнеет и теплеет. */
float wet = (1.0 - m) * smoothstep(th - 0.44, th - 0.03, p);
col = mix(col, col * vec3(0.93, 0.86, 0.74), wet * bell * 0.90);

/* Пигмент собирается по кромке, но кромка рваная, не линия. */
float rim = smoothstep(0.18, 0.70, m) * (1.0 - smoothstep(0.70, 0.99, m));
rim *= 0.55 + 0.70 * (clump + 0.5);
col *= 1.0 - 0.30 * rim * bell;

/* Тушь: сине-чёрный на тёплой бумаге, зерно и волокна вместо ступеней. */
float tooth = hash21(floor(uv * 150.0) * 0.041 + 1.3);
float dens = clamp(1.0 - luma(col), 0.0, 1.0);
dens = pow(dens, 0.92) * (0.86 + 0.26 * tooth) * (0.90 + 0.20 * (hair + 0.5));
dens = clamp(dens, 0.0, 1.0);
vec3 wash = mix(vec3(0.900, 0.875, 0.825), vec3(0.075, 0.085, 0.115), dens);
float sep = smoothstep(0.12, 0.38, dens) * (1.0 - smoothstep(0.40, 0.74, dens));
wash = mix(wash, vec3(0.40, 0.28, 0.19), sep * 0.32);
wash = mix(wash, col, 0.10);
col = mix(col, wash, bell * 0.84);

/* Брызги у фронта: редкие капли со смещённым центром и мягким краем. */
vec2 cell = floor(uv * 17.0);
vec2 fc = fract(uv * 17.0) - 0.5;
float hs = hash21(cell * 0.23 + 2.1);
vec2 jit = vec2(hash21(cell * 0.19 + 0.7), hash21(cell * 0.17 + 3.9)) - 0.5;
float dd = length(fc - jit * 0.55);
float drop = (1.0 - smoothstep(0.05, 0.15, dd)) * step(0.90, hs);
float nearFront = 1.0 - smoothstep(0.0, 0.55, abs(m - 0.5));
col = mix(col, vec3(0.070, 0.075, 0.100), drop * nearFront * bell * 0.85);

gl_FragColor = vec4(col, 1.0);
}`;

/* --- eqBars --- */
const EQBARS_BODY = `/* Эквалайзер.
LED-столбцы растут снизу вверх со стаггером, сегменты вспыхивают
при переключении: зелёный низ → янтарная середина → красный верх,
пиковый колпачок бежит по кромке.
key = segY*0.78 + hash(col)*0.22 ∈ [0,1] → th ∈ [-0.30,1.30],
окно ±0.14: -0.5 < -0.44 и 1.5 > 1.44 → края чисты.
Порог СТАТИЧЕН (раскрытие монотонное); свечение фронтов, LED-тон,
колпачок и тёмная сетка сегментов умножены на колокол bell
(0 на краях). Выборка без искажений — 2 сэмплера, дешёвый класс. */
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
float cols = 14.0;
float segs = 12.0;
float col = floor(uv.x * cols);
float cn = hash21(vec2(col * 0.71, 3.3));
float segY = floor(uv.y * segs) / segs;
float key = clamp(segY * 0.78 + cn * 0.22, 0.0, 1.0);
float th = mix(-0.30, 1.30, key);
float m = smoothstep(th - 0.14, th + 0.14, p);
vec3 a = texture2D(uFrom, clamp(coverUv(uv, uFromRes), 0.002, 0.998)).rgb;
vec3 b = texture2D(uTo, clamp(coverUv(uv, uToRes), 0.002, 0.998)).rgb;
vec3 c = mix(a, b, m);
/* Фронт сегмента вспыхивает цветом LED-метра по высоте. */
float edge = 1.0 - abs(m * 2.0 - 1.0);
vec3 led = mix(vec3(0.16, 0.95, 0.36), vec3(1.0, 0.76, 0.16), smoothstep(0.34, 0.62, uv.y));
led = mix(led, vec3(1.0, 0.22, 0.18), smoothstep(0.66, 0.90, uv.y));
c += led * edge * bell * 0.55;
/* Пиковый колпачок: тонкая яркая линия у самой кромки столбца. */
float cap = smoothstep(0.30, 0.48, m) * (1.0 - smoothstep(0.48, 0.60, m));
c += vec3(0.90, 1.0, 0.95) * cap * bell * 0.30;
/* Тёмные зазоры сегментов и столбцов — графика LED-панели. */
vec2 f = vec2(fract(uv.x * cols), fract(uv.y * segs));
float gap = 1.0 - smoothstep(0.0, 0.10, min(f.x, 1.0 - f.x));
gap = max(gap, 1.0 - smoothstep(0.0, 0.16, min(f.y, 1.0 - f.y)));
c *= 1.0 - 0.28 * gap * bell;
gl_FragColor = vec4(c, 1.0);
}`;

/* --- vinyl --- */
const VINYL_BODY = `/* Винил.
Обложка проворачивается как пластинка: угловой свип открывает
новую, канавки и два встречных блика живут только под колоколом,
бумажный лейбл в центре перекидывается раньше остального кадра.
key = a01*0.86 + r*0.14 ∈ [0,1] → th ∈ [-0.30,1.30], окно ±0.16:
-0.5 < -0.46 и 1.5 > 1.46 → края чисты. Порог статичен.
spin ∝ bell (0 на краях → выборка не тронута); канавки, блик,
лейбл-тон, ось и подсветка фронта тоже под bell. 2 сэмплера.
Шов atan — стартовая линия свипа (как у часовой шторки), не разрез:
порог монотонен, при p=-0.5/1.5 кадр чистый. */
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
vec2 d = uv - 0.5;
float r = length(d);
float ang = atan(d.y + 0.00001, d.x + 0.00001) / 6.2831853;
float a01 = fract(ang + 0.25);
float key = clamp(a01 * 0.86 + clamp(r * 1.4142, 0.0, 1.0) * 0.14, 0.0, 1.0);
float th = mix(-0.30, 1.30, key);
float m = smoothstep(th - 0.16, th + 0.16, p);
/* Лейбл перекидывается первым — как смена пластинки на оси. */
float mLabel = smoothstep(-0.10, 0.42, p);
float label = 1.0 - smoothstep(0.13, 0.17, r);
m = mix(m, mLabel, label);
float spin = bell * 2.2;
vec2 uvF = clamp(coverUv(0.5 + rot2(spin) * d, uFromRes), 0.002, 0.998);
vec2 uvT = clamp(coverUv(0.5 + rot2(-spin * 0.55) * d, uToRes), 0.002, 0.998);
vec3 a = texture2D(uFrom, uvF).rgb;
vec3 b = texture2D(uTo, uvT).rgb;
vec3 c = mix(a, b, m);
/* Канавки: тонкие концентрические кольца вне лейбла. */
float groove = 0.5 + 0.5 * sin(r * 170.0);
float disc = smoothstep(0.16, 0.22, r);
c *= 1.0 - 0.10 * bell * groove * disc;
/* Анаморфный блик: два встречных светлых сектора, медленно ползут. */
float shine = pow(abs(sin(ang * 6.2831853 + uTime * 0.7)), 6.0);
c += vec3(0.85, 0.92, 1.0) * shine * disc * bell * 0.16;
/* Тёплая кромка фронта свипа. */
float edge = 1.0 - abs(m * 2.0 - 1.0);
c += vec3(1.0, 0.90, 0.66) * edge * bell * 0.14;
/* Лейбл: бумажный тон и тёмная ось-точка. */
c = mix(c, mix(vec3(0.93, 0.87, 0.74), c, 0.45), label * bell * 0.55);
float spindle = 1.0 - smoothstep(0.012, 0.028, r);
c = mix(c, vec3(0.08, 0.08, 0.09), spindle * bell * 0.9);
gl_FragColor = vec4(c, 1.0);
}`;

/* --- dither --- */
const DITHER_BODY = `/* Дизеринг.
Упорядоченная матрица Байера 8×8 (рекурсия B2 через mod/floor,
без битовых операций — GLSL ES 1.00): пиксель-блоки перекидываются
по точному ретро-паттерну, в середине — постеризация и короткая
1-битная вспышка палитры. Ни одного шума: 2 сэмплера, самый
дешёвый эффект реестра.
bayer ∈ (0,1) → th ∈ (-0.29,1.29), окно ±0.10 → края чисты.
Порог статичен; пикселизация выборки, постеризация и duo-вспышка
под колоколом (duo — под bell², живёт только в середине). */
float b2(float x, float y) {
return mod(3.0 * x + 2.0 * y, 4.0);
}
float bayer8(vec2 c) {
vec2 c0 = mod(c, 2.0);
vec2 c1 = mod(floor(c / 2.0), 2.0);
vec2 c2 = mod(floor(c / 4.0), 2.0);
return (16.0 * b2(c0.x, c0.y) + 4.0 * b2(c1.x, c1.y) + b2(c2.x, c2.y) + 0.5) / 64.0;
}
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
float grid = 56.0;
vec2 cell = floor(uv * grid);
float key = bayer8(cell);
float th = mix(-0.30, 1.30, key);
float m = smoothstep(th - 0.10, th + 0.10, p);
/* Пикселизация под колоколом: на краях sampleUv = uv. */
vec2 s = mix(uv, (cell + 0.5) / grid, bell * 0.85);
vec3 a = texture2D(uFrom, clamp(coverUv(s, uFromRes), 0.002, 0.998)).rgb;
vec3 b = texture2D(uTo, clamp(coverUv(s, uToRes), 0.002, 0.998)).rgb;
vec3 c = mix(a, b, m);
/* Ретро-графика: 4 уровня, затем 1-битная duo-палитра в пике. */
c = mix(c, floor(c * 4.0 + 0.5) / 4.0, bell * 0.45);
float bit = step(0.5, luma(c));
vec3 duo = mix(vec3(0.07, 0.10, 0.08), vec3(0.62, 0.94, 0.55), bit);
c = mix(c, duo, bell * bell * 0.5);
gl_FragColor = vec4(c, 1.0);
}`;

/* --- crt --- */
const CRT_BODY = `/* Кинескоп.
Кадр схлопывается в яркую горизонтальную линию, линия — в точку,
вспышка — и новая обложка разворачивается обратно со скан-линиями
и фосфорным оттенком. Смена канала спрятана в пике колокола.
Геометрия: sy/sx = 1 при bell=0 → на краях выборка и маска
тождественны (чистый from при p=-0.5, чистый to при p=1.5);
m = smoothstep по t=(p+0.5)/2 монотонен. Безель, накал, свечение
линии/точки, скан-линии, фосфор, мерцание, виньетка и дрожание
строк — всё под колоколом. 2 сэмплера.
mediump: сиды hash ограничены mod и масштабом (аргументы ≤ ~12). */
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
float t = clamp((p + 0.5) * 0.5, 0.0, 1.0);
float m = smoothstep(0.46, 0.54, t);
/* Сжатие: по Y весь колокол, по X только у самого пика. */
float sy = 1.0 - 0.985 * bell;
float sx = 1.0 - 0.985 * smoothstep(0.86, 1.0, bell);
vec2 q = (uv - 0.5) / vec2(sx, sy);
/* Дрожание трекинга на развороте нового кадра. */
float jit = (hash21(vec2(floor(uv.y * 40.0) * 0.15, mod(floor(uTime * 16.0), 7.0) * 0.83 + 1.1)) - 0.5)
* 0.02 * bell * smoothstep(0.55, 0.85, t);
vec2 uvS = clamp(coverUv(0.5 + q + vec2(jit, 0.0), uFromRes), 0.002, 0.998);
vec2 uvT = clamp(coverUv(0.5 + q + vec2(jit, 0.0), uToRes), 0.002, 0.998);
vec3 a = texture2D(uFrom, uvS).rgb;
vec3 b = texture2D(uTo, uvT).rgb;
vec3 c = mix(a, b, m);
/* Безель выключенного экрана за пределами сжатого кадра. */
float inside = (1.0 - step(sy * 0.5, abs(uv.y - 0.5)))
* (1.0 - step(sx * 0.5, abs(uv.x - 0.5)));
c = mix(vec3(0.016, 0.020, 0.024), c * (1.0 + 2.2 * bell), inside);
/* Горячая линия и точка в пике схлопывания. */
float core = smoothstep(0.88, 1.0, bell);
float ly = (uv.y - 0.5) * 30.0;
float line = exp(-ly * ly) * core;
float dd = length(uv - 0.5) * 42.0;
float spark = exp(-dd * dd) * smoothstep(0.96, 1.0, bell);
c += vec3(0.72, 0.94, 1.0) * line * (0.55 + 0.45 * sx);
c += vec3(0.95, 1.0, 1.0) * spark * 1.4;
/* Скан-линии, фосфорный оттенок, мерцание и виньетка. */
float scan = 0.5 + 0.5 * sin(uv.y * 140.0 - uTime * 9.0);
c *= 1.0 - 0.16 * bell * scan;
c = mix(c, c * vec3(0.92, 1.06, 0.98), bell * 0.5);
float fl = hash21(vec2(mod(floor(uTime * 14.0), 7.0) * 1.13, 3.7));
c *= 1.0 + (fl - 0.5) * 0.10 * bell;
c *= 1.0 - 0.22 * bell * smoothstep(0.42, 0.74, length(uv - 0.5));
gl_FragColor = vec4(c, 1.0);
}`;

/* --- inkBloom --- */
const INKBLOOM_BODY = `/* Чернила в воде.
Капля распускается из зерна: радиальный фронт по ридж-шуму даёт
пальцы-щупальца (никаких прямых стыков), впереди идёт холодный
влажный ореол, пигмент собирается по кромке, весь кадр в середине
получает водную чернильную градацию. Честная диффузия вместо
мазков кисти.
key = dr*0.66 + (1-ridge)*0.34 ∈ [0,1] → th ∈ [-0.30,1.30],
окно ±0.16: -0.5 < -0.46 и 1.5 > 1.46 → края чисты. Порог
СТАТИЧЕН — раскрытие монотонное. Адвекция выборки, ореол, кромка
и градация под колоколом; капля-зерно гаснет своими множителями
(smoothstep по p и (1-m)) — на обоих краях её нет. 2 сэмплера.
mediump: аргументы шума ≤ ~14.3. */
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
vec2 seed = vec2(0.42, 0.55);
float dr = clamp(length(uv - seed) / 0.85, 0.0, 1.0);
float n1 = liquidNoise(uv * 3.2 + 1.7);
float n2 = liquidNoise(uv * 6.5 + 4.1);
float n3 = liquidNoise(uv * 12.0 + 2.3);
float fbm = n1 * 0.50 + n2 * 0.32 + n3 * 0.18;
float ridge = 1.0 - abs(fbm * 2.0 - 1.0);
float key = clamp(dr * 0.66 + (1.0 - ridge) * 0.34, 0.0, 1.0);
float th = mix(-0.30, 1.30, key);
float m = smoothstep(th - 0.16, th + 0.16, p);
/* Адвекция: чернила тянут пиксели в стороны от зерна. */
vec2 flow = (vec2(n2, n3) - 0.5) * 0.05 * bell;
vec3 a = texture2D(uFrom, clamp(coverUv(uv + flow, uFromRes), 0.002, 0.998)).rgb;
vec3 b = texture2D(uTo, clamp(coverUv(uv - flow, uToRes), 0.002, 0.998)).rgb;
vec3 c = mix(a, b, m);
/* Влажный ореол впереди фронта: бумага холодеет и темнеет. */
float wet = (1.0 - m) * smoothstep(th - 0.50, th - 0.05, p);
c = mix(c, c * vec3(0.86, 0.91, 1.02) * 0.94, wet * bell * 0.85);
/* Пигмент собирается по кромке распускания. */
float rim = smoothstep(0.12, 0.50, m) * (1.0 - smoothstep(0.50, 0.94, m));
c *= 1.0 - 0.24 * rim * bell;
/* Водная градация: сине-чернильные тени, светлая вода, немного
исходного оттенка — чтобы обложка оставалась узнаваемой. */
float lum = luma(c);
vec3 ink = mix(vec3(0.06, 0.09, 0.16), vec3(0.86, 0.90, 0.97), smoothstep(0.08, 0.92, lum));
ink = mix(ink, c, 0.35);
c = mix(c, ink, bell * 0.60);
/* Капля-зерно: тёмная точка в самом начале, до раскрытия. */
float sd = length(uv - seed) * 26.0;
float drop = exp(-sd * sd) * smoothstep(-0.46, -0.28, p) * (1.0 - m);
c = mix(c, vec3(0.05, 0.07, 0.12), drop * 0.85);
gl_FragColor = vec4(c, 1.0);
}`;

/* --- bassPulse --- */
const BASSPULSE_BODY = `/* Бас-импульс.
Раскрытие КВАНТОВАННЫМИ кольцами (floor по радиусу) — новая обложка
проступает скачками, как удары саба, а не плавной водой. Два гауссовых
удара в середине перехода сжимают кадр (насос) и поднимают яркость;
жёсткие кольца ударной волны бегут наружу (pow от fract — тонкий фронт).
key ∈ {0..1} → th ∈ [-0.30, 1.30], окно ±0.12: -0.5 < -0.42 и
1.5 > 1.42 → края чисты. Насос, кольца, подъём и кромка умножены на
колокол bell (hit сам ≈0 на краях, bell страхует) — протокол мгновенной
подмены img в player/coverImage.js не нарушен. 2 сэмплера, без hash. */
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
vec2 d = uv - 0.5;
float r = length(d);
vec2 dir = d / max(r, 0.0001);
/* Квантованный радиус: раскрытие скачет кольцами. */
float key = clamp(r / 0.7071, 0.0, 1.0);
key = floor(key * 6.0 + 0.5) / 6.0;
float th = mix(-0.30, 1.30, key);
float m = smoothstep(th - 0.12, th + 0.12, p);
/* Два удара в середине перехода (t = 0..1). */
float t = clamp((p + 0.5) * 0.5, 0.0, 1.0);
float h1 = (t - 0.32) * 9.0;
float h2 = (t - 0.66) * 9.0;
float hit = (exp(-h1 * h1) + exp(-h2 * h2)) * bell;
/* Насос: кадр сжимается на ударе и отпускает. */
float pump = 1.0 - 0.055 * hit;
vec2 uvS = 0.5 + d * pump;
/* Жёсткие кольца ударной волны бегут наружу. */
float ring = pow(fract(r * 8.0 - p * 3.0), 6.0) * bell;
ring *= 1.0 - smoothstep(0.35, 0.72, r);
vec2 off = dir * ring * 0.028;
vec3 a = texture2D(uFrom, clamp(coverUv(uvS + off, uFromRes), 0.002, 0.998)).rgb;
vec3 b = texture2D(uTo, clamp(coverUv(uvS - off, uToRes), 0.002, 0.998)).rgb;
vec3 c = mix(a, b, m);
c *= 1.0 + 0.20 * hit;
c += vec3(1.0, 0.60, 0.28) * ring * 0.55;
/* Тёмная кромка фронта — удар читается и на светлой обложке. */
float edge = 1.0 - abs(m * 2.0 - 1.0);
c *= 1.0 - 0.16 * edge * bell;
gl_FragColor = vec4(c, 1.0);
}`;

/* --- waveform --- */
const WAVEFORM_BODY = `/* Осциллограмма.
Фронт раскрытия — живая трасса: три гармоники под огибающей всплеска
(env = sin(x·π) гасит wiggle у краёв кадра). Новая обложка прорастает
СНИЗУ до линии; фосфорный луч (exp(-dl²·900)) + мягкое свечение +
trailing echo рисуют трассу, луч тянет пиксели к линии.
line = p + shape·env·0.18·bell ∈ [p-0.18, p+0.18]; окно ±0.10:
при p=-0.5 верхняя кромка line+0.10 ≤ -0.22 < 0 → m=0 (чистый from);
при p=1.5 нижняя кромка ≥ 1.22 > 1 → m=1 (чистый to). Скорость свипа
≈2.8/с ≪ скорости wiggle (≤0.5/с) — раскрытие монотонное. Луч, свечение,
echo и pull под колоколом. 2 сэмплера, без hash; sin-аргументы ≤ ~57
(прецедент glitch/crt: 126). */
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
float x = uv.x;
/* Осциллограмма: три гармоники под огибающей всплеска. */
float ph = uTime * 2.2;
float shape = sin(x * 12.566 + ph) * 0.55
+ sin(x * 31.416 - ph * 1.7) * 0.30
+ sin(x * 56.549 + ph * 0.6) * 0.15;
float env = sin(x * 3.14159);
float line = p + shape * env * 0.18 * bell;
float m = 1.0 - smoothstep(line - 0.10, line + 0.10, uv.y);
/* Луч тянет пиксели к трассе. */
float dl = abs(uv.y - line);
float pull = exp(-dl * dl * 160.0) * bell;
vec2 off = vec2(0.0, pull * 0.035);
vec3 a = texture2D(uFrom, clamp(coverUv(uv + off, uFromRes), 0.002, 0.998)).rgb;
vec3 b = texture2D(uTo, clamp(coverUv(uv - off, uToRes), 0.002, 0.998)).rgb;
vec3 c = mix(a, b, m);
/* Фосфорный луч трассы + мягкое свечение + trailing echo. */
float beam = exp(-dl * dl * 900.0) * bell;
float glow = exp(-dl * dl * 90.0) * bell;
float dl2 = abs(uv.y - (line - 0.12 * bell));
float echo = exp(-dl2 * dl2 * 400.0) * bell;
vec3 scope = vec3(0.40, 1.0, 0.60);
c += scope * (beam * 0.85 + glow * 0.22 + echo * 0.30);
gl_FragColor = vec4(c, 1.0);
}`;

/* --- prism --- */
const PRISM_BODY = `/* Призма.
Чистая симметричная оптика (не шум glitch): RGB-каналы веером
расходятся по горизонтали с лёгким наклоном и собираются обратно
уже новой обложкой; у from/to веер встречный — в момент подмены
спектральный размах максимален. Линза у шва слегка увеличивает кадр,
по кромке бежит спектральная радуга (cos-палитра) + холодный блик.
front = uv.x + наклон ∈ [-0.05, 1.05], окно ±0.14 → края чисты.
Дисперсия ∝ bell (0 на краях → каналы точно собраны), линза, радуга
и блик под колоколом. 6 сэмплеров (класс ripple/wipe), без hash;
cos-аргументы ≤ ~33 (прецедент glitch: sin 126). */
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
float front = uv.x + (uv.y - 0.5) * 0.10;
float m = 1.0 - smoothstep(p - 0.14, p + 0.14, front);
float edge = 1.0 - abs(m * 2.0 - 1.0);
float q = (front - p) * 7.0;
float seam = exp(-q * q) * bell;
/* Стеклянная линза у шва слегка увеличивает кадр. */
vec2 uvS = uv + (uv - 0.5) * seam * 0.035;
/* Дисперсия: каналы веером расходятся и собираются обратно. */
float disp = bell * (0.020 + 0.045 * edge);
vec2 fan = vec2(1.0, 0.15) * disp;
vec2 uvF = clamp(coverUv(uvS, uFromRes), 0.002, 0.998);
vec2 uvT = clamp(coverUv(uvS, uToRes), 0.002, 0.998);
vec3 a = vec3(
texture2D(uFrom, clamp(uvF - fan, 0.002, 0.998)).r,
texture2D(uFrom, uvF).g,
texture2D(uFrom, clamp(uvF + fan, 0.002, 0.998)).b);
vec3 b = vec3(
texture2D(uTo, clamp(uvT + fan, 0.002, 0.998)).r,
texture2D(uTo, uvT).g,
texture2D(uTo, clamp(uvT - fan, 0.002, 0.998)).b);
vec3 c = mix(a, b, m);
/* Спектральная кромка: радуга бежит по шву. */
float t = (front - p) * 3.0 + uv.y * 0.5;
vec3 rainbow = 0.5 + 0.5 * cos(6.2831853 * (t + vec3(0.0, 0.33, 0.67)));
c += rainbow * seam * 0.38;
/* Холодный блик стекла по самой кромке. */
c += vec3(0.85, 0.92, 1.0) * seam * seam * 0.30;
gl_FragColor = vec4(c, 1.0);
}`;

/* --- mercury --- */
const MERCURY_BODY = `/* Ртуть.
Пять арт-направленных капель жидкого металла ползут и сливаются
(дрейф центров под колоколом), поле F = Σ r²/(d²+eps) задаёт порядок
раскрытия: центры капель съедают старый кадр первыми. Хромовая кромка
(m ≈ 0.6): полосатое фейковое окружение, деформированное полем F,
серебряный тон + горячие блики pow(env, 8); впереди капли — тень
поверхностного натяжения, внутри кромки — преломление выборки.
key = 1 - clamp(F*0.5) ∈ [0,1] → th ∈ [-0.30, 1.30], окно ±0.12:
-0.5 < -0.42 и 1.5 > 1.42 → края чисты при ЛЮБОМ поле. Дрейф центров,
преломление, тень, хром и блики под bell (на краях центры статичны,
кадр чистый). 2 сэмплера + 2 liquidNoise (аргументы ≤ ~13); sin ≤ ~18. */
float blob(vec2 uv, vec2 c, float r) {
vec2 d = uv - c;
return r * r / (dot(d, d) + 0.0045);
}
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
/* Пять капель ртути ползут и сливаются (движение под колоколом). */
float t = uTime;
vec2 c0 = vec2(0.22, 0.30) + vec2(sin(t * 1.3), cos(t * 1.1)) * 0.035 * bell;
vec2 c1 = vec2(0.74, 0.24) + vec2(sin(t * 1.7 + 2.0), cos(t * 1.2 + 1.0)) * 0.035 * bell;
vec2 c2 = vec2(0.50, 0.62) + vec2(sin(t * 1.1 + 4.0), cos(t * 1.5 + 3.0)) * 0.045 * bell;
vec2 c3 = vec2(0.28, 0.80) + vec2(sin(t * 1.5 + 1.0), cos(t * 1.3 + 5.0)) * 0.035 * bell;
vec2 c4 = vec2(0.80, 0.74) + vec2(sin(t * 1.2 + 3.0), cos(t * 1.6 + 2.0)) * 0.035 * bell;
float F = blob(uv, c0, 0.16) + blob(uv, c1, 0.13) + blob(uv, c2, 0.20)
+ blob(uv, c3, 0.12) + blob(uv, c4, 0.15);
float key = 1.0 - clamp(F * 0.5, 0.0, 1.0);
float th = mix(-0.30, 1.30, key);
float m = smoothstep(th - 0.12, th + 0.12, p);
float rim = smoothstep(0.15, 0.60, m) * (1.0 - smoothstep(0.60, 0.95, m));
/* Преломление внутри металлической кромки. */
vec2 off = (vec2(liquidNoise(uv * 6.0 + 2.3), liquidNoise(uv * 6.0 + 7.1)) - 0.5) * 0.05 * rim * bell;
vec3 a = texture2D(uFrom, clamp(coverUv(uv + off, uFromRes), 0.002, 0.998)).rgb;
vec3 b = texture2D(uTo, clamp(coverUv(uv - off, uToRes), 0.002, 0.998)).rgb;
vec3 c = mix(a, b, m);
/* Тень поверхностного натяжения впереди капли. */
float ahead = (1.0 - m) * smoothstep(th - 0.28, th - 0.02, p);
c *= 1.0 - 0.18 * ahead * bell;
/* Хром: полосатое фейковое окружение, деформированное полем. */
float env = 0.5 + 0.5 * sin((uv.x + uv.y) * 9.0 + F * 5.0 + t * 1.5);
vec3 silver = vec3(0.82, 0.85, 0.90) * (0.55 + 0.45 * env);
c = mix(c, silver, rim * bell * 0.75);
c += vec3(1.0) * pow(env, 8.0) * rim * bell * 0.5;
gl_FragColor = vec4(c, 1.0);
}`;

/* --- dust --- */
const DUST_BODY = `/* Пыль.
Старый кадр крошится на зерно и сдувается вправо (ветер): ячейки
34×34 имеют порог с направленным сдвигом (левые осыпаются первыми),
половина МЕЛКИХ зёрен (96×96) осыпается на 0.18 раньше фронта своей
ячейки — настоящая эрозия впереди фронта, оба слагаемых m монотонны.
Старый кадр сносится вправо (lp²), обесцвечивается, редкие зёрна
бликуют в полёте. Нейтральная пыль без огня — подходит любой обложке.
th ∈ [-0.20, 1.20], окно ±0.10; зерно gth ≥ -0.38 → нижняя кромка
-0.48 > -0.5, верхняя 1.30 < 1.5 → края чисты. lp = (p-th)/0.2:
0 при p=-0.5, 1 при p=1.5 для всех ячеек. Снос, обесцвечивание,
блики и кромка под bell. 2 сэмплера + 3 hash (аргументы ≤ ~12). */
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
vec2 cell = floor(uv * 34.0);
float h = hash21(cell * 0.31 + 1.9);
float key = clamp(h * 0.62 + uv.x * 0.38, 0.0, 1.0);
float th = mix(-0.20, 1.20, key);
float m = smoothstep(th - 0.10, th + 0.10, p);
/* Мелкое зерно: половина зёрен осыпается раньше фронта ячейки. */
vec2 fine = floor(uv * 96.0);
float gh = hash21(fine * 0.06 + 2.1);
float gth = th - 0.18 * step(0.5, gh);
m = max(m, smoothstep(gth - 0.10, gth + 0.10, p));
/* Локальный распад: снос вправо, обесцвечивание, блики. */
float lp = clamp((p - th) / 0.2, 0.0, 1.0);
vec2 wind = vec2(0.09, (h - 0.5) * 0.05) * lp * lp * bell;
vec3 a = texture2D(uFrom, clamp(coverUv(uv - wind, uFromRes), 0.002, 0.998)).rgb;
vec3 b = texture2D(uTo, clamp(coverUv(uv, uToRes), 0.002, 0.998)).rgb;
a = mix(a, vec3(luma(a)), lp * 0.35 * bell);
vec3 c = mix(a, b, m);
/* Пылевые искры: редкие зёрна бликуют в полёте. */
float spark = step(0.985, hash21(fine * 0.08 + 3.7)) * (1.0 - abs(lp * 2.0 - 1.0)) * bell;
c += vec3(0.92, 0.86, 0.74) * spark * 0.6;
float edge = 1.0 - abs(m * 2.0 - 1.0);
c *= 1.0 - 0.12 * edge * bell;
gl_FragColor = vec4(c, 1.0);
}`;

/* --- halftone --- */
const HALFTONE_BODY = `/* Полутон — печатный растр.
Кадр распадается на цветные растровые точки: старые сжимаются,
новые растут поверх тёплой бумаги. Растр повёрнут на ~15°, радиус
точки ∝ темноте (sqrt), по кромке собирается краска, голубой ghost
со сдвигом imитирует несовмещение красок дешёвой печати.
Порог ячейки key = hash*0.55 + x*0.45 ∈ [0,1] → th ∈ [-0.30,1.30],
окно ±0.14: -0.5 < -0.44 и 1.5 > 1.44 → края чисты. База mix(a,b,m)
на краях даёт чистый from/to; ВЕСЬ растровый слой умножен на колокол
bell (0 на краях) — протокол мгновенной подмены img не нарушен.
4 сэмплера (база + центры ячеек), hash-аргументы ≤ ~12. */
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
/* Растр повёрнут: клетки считаем в ruv, центры возвращаем в uv. */
float ang = 0.26;
vec2 ruv = rot2(ang) * (uv - 0.5) + 0.5;
float grid = 26.0;
vec2 cell = floor(ruv * grid);
vec2 cuv = (cell + 0.5) / grid;
vec2 suv = rot2(-ang) * (cuv - 0.5) + 0.5;
float h = hash21(cell * 0.37 + 1.7);
float key = clamp(h * 0.55 + cuv.x * 0.45, 0.0, 1.0);
float th = mix(-0.30, 1.30, key);
float m = smoothstep(th - 0.14, th + 0.14, p);
/* База: чистые края на любой позиции. */
vec3 a = texture2D(uFrom, clamp(coverUv(uv, uFromRes), 0.002, 0.998)).rgb;
vec3 b = texture2D(uTo, clamp(coverUv(uv, uToRes), 0.002, 0.998)).rgb;
vec3 base = mix(a, b, m);
/* Цвет в центре ячейки: точка несёт цвет своей картинки. */
vec3 ca = texture2D(uFrom, clamp(coverUv(suv, uFromRes), 0.002, 0.998)).rgb;
vec3 cb = texture2D(uTo, clamp(coverUv(suv, uToRes), 0.002, 0.998)).rgb;
/* Радиус ∝ темноте: старые сжимаются (1-m), новые растут (m). */
float d = length(fract(ruv * grid) - 0.5);
float maxR = 0.62;
float rA = sqrt(clamp(1.0 - luma(ca), 0.0, 1.0)) * maxR * (1.0 - m);
float rB = sqrt(clamp(1.0 - luma(cb), 0.0, 1.0)) * maxR * m;
float aa = 0.06;
float dotA = 1.0 - smoothstep(rA - aa, rA + aa, d);
float dotB = 1.0 - smoothstep(rB - aa, rB + aa, d);
/* Гасим вырожденные точки: нулевой радиус не оставляет спеклов. */
dotA *= smoothstep(0.0, 0.04, rA);
float liveB = smoothstep(0.0, 0.04, rB);
dotB *= liveB;
/* Тёплая бумага с зерном. */
float grain = hash21(floor(uv * 140.0) * 0.05 + 3.1);
vec3 paper = vec3(0.93, 0.91, 0.86) * (0.97 + 0.06 * grain);
vec3 ht = paper;
ht = mix(ht, ca, dotA);
ht = mix(ht, cb, dotB);
/* Накопление краски по кромке новой точки. */
float rimB = dotB * smoothstep(rB * 0.66, rB, d);
ht *= 1.0 - 0.22 * rimB;
/* Несовмещение красок: голубой ghost новых точек со сдвигом. */
float dOff = length(fract(ruv * grid + vec2(0.07, 0.05)) - 0.5);
float ghost = (1.0 - smoothstep(rB - aa, rB + aa, dOff)) * (1.0 - dotB) * liveB;
ht = mix(ht, vec3(0.25, 0.62, 0.90), ghost * 0.20);
/* Растровый слой только под колоколом. */
vec3 col = mix(base, ht, bell * 0.95);
gl_FragColor = vec4(col, 1.0);
}`;

/* --- slitscan --- */
const SLITSCAN_BODY = `/* Слайд-скан.
Каждая строка кадра живёт в своём времени: крупные ленты + мелкий
статичный джиттер строки дают задержку, локальный прогресс
lp = p + offset·bell, фронт по x. У фронта строки тянутся
горизонтальной размазкой, входящий/исходящий кадр получает
направленное размытие вторым тапом, размазанные зоны теряют цвет.
Сканирующая голова — яркий вертикальный луч с дрожанием по строкам,
плюс волосяные линии на границах строк (fract, не sin — mediump).
Окно ±0.16: при bell=0 lp=p → -0.5 даёт m=0, 1.5 даёт m=1 для ВСЕХ
строк (края чисты). Задержка статична — раскрытие монотонное, строки
не мигают назад. Смещения, размазка, луч и линии — под колоколом.
4 сэмплера, hash/noise-аргументы ≤ ~14. */
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
float rows = 64.0;
float row = floor(uv.y * rows);
/* Ленты строк: крупная волна + статичный джиттер строки. */
float band = liquidNoise(vec2(uv.y * 2.5, 1.3));
float rn = hash21(vec2(row * 0.17, 4.9));
float offset = ((band - 0.5) * 0.34 + (rn - 0.5) * 0.10) * bell;
float lp = p + offset;
float m = clamp(1.0 - smoothstep(lp - 0.16, lp + 0.16, uv.x), 0.0, 1.0);
float env = 1.0 - abs(m * 2.0 - 1.0);
/* Временная размазка: строки тянутся у своего фронта + шаг сканера. */
float tq = floor(uTime * 10.0);
float jit = (hash21(vec2(row * 0.21, mod(tq, 7.0) * 0.9 + 2.3)) - 0.5) * 0.03 * bell;
float drag = ((band - 0.5) * 0.22 + (rn - 0.5) * 0.06) * env * bell + jit;
vec2 uvA = clamp(coverUv(uv + vec2(drag, 0.0), uFromRes), 0.002, 0.998);
vec2 uvB = clamp(coverUv(uv - vec2(drag, 0.0), uToRes), 0.002, 0.998);
vec3 a = texture2D(uFrom, uvA).rgb;
vec3 b = texture2D(uTo, uvB).rgb;
/* Направленное размытие вторым тапом у фронта (env=0 на краях). */
vec3 a2 = texture2D(uFrom, clamp(uvA + vec2(drag * 1.6, 0.0), 0.002, 0.998)).rgb;
vec3 b2 = texture2D(uTo, clamp(uvB - vec2(drag * 1.6, 0.0), 0.002, 0.998)).rgb;
a = mix(a, a2, env * 0.45);
b = mix(b, b2, env * 0.45);
vec3 col = mix(a, b, m);
/* Размазанные зоны теряют цвет — плёнка тянется. */
col = mix(col, vec3(luma(col)), env * 0.22 * bell);
/* Сканирующая голова: вертикальный луч с дрожанием по строкам. */
float headX = clamp(p, 0.0, 1.0) + (rn - 0.5) * 0.05 * bell;
float q = (uv.x - headX) * 20.0;
float beam = exp(-q * q) * bell;
col += vec3(0.75, 0.90, 1.0) * beam * 0.55;
col += vec3(0.95, 1.0, 1.0) * beam * beam * 0.35;
/* Волосяные линии границ строк: fract вместо sin (mediump-safe). */
float f = fract(uv.y * rows);
float scan = 1.0 - smoothstep(0.0, 0.12, min(f, 1.0 - f));
col *= 1.0 - 0.10 * bell * scan;
gl_FragColor = vec4(col, 1.0);
}`;

export const SHADER_EFFECTS = {
  mosaic: { labelKey: 'coverFx.effect.mosaic', descKey: 'coverFx.effect.mosaicDesc', icon: 'grid', duration: 700, fragment: MOSAIC_BODY },
  ripple: { labelKey: 'coverFx.effect.ripple', descKey: 'coverFx.effect.rippleDesc', icon: 'locate', duration: 720, fragment: RIPPLE_BODY },
  wipe: { labelKey: 'coverFx.effect.wipe', descKey: 'coverFx.effect.wipeDesc', icon: 'chevronRight', duration: 620, fragment: WIPE_BODY },
  glitch: { labelKey: 'coverFx.effect.glitch', descKey: 'coverFx.effect.glitchDesc', icon: 'shuffle', duration: 640, fragment: GLITCH_BODY },
  embers: { labelKey: 'coverFx.effect.embers', descKey: 'coverFx.effect.embersDesc', icon: 'sparkle', duration: 820, fragment: EMBERS_BODY },
  blinds: { labelKey: 'coverFx.effect.blinds', descKey: 'coverFx.effect.blindsDesc', icon: 'queue', duration: 700, fragment: BLINDS_BODY },
  inkBrush: { labelKey: 'coverFx.effect.inkBrush', descKey: 'coverFx.effect.inkBrushDesc', icon: 'palette', duration: 1250, fragment: INKBRUSH_BODY },
  eqBars: { labelKey: 'coverFx.effect.eqBars', descKey: 'coverFx.effect.eqBarsDesc', icon: 'wave', duration: 700, fragment: EQBARS_BODY },
  vinyl: { labelKey: 'coverFx.effect.vinyl', descKey: 'coverFx.effect.vinylDesc', icon: 'disc', duration: 900, fragment: VINYL_BODY },
  dither: { labelKey: 'coverFx.effect.dither', descKey: 'coverFx.effect.ditherDesc', icon: 'grid', duration: 620, fragment: DITHER_BODY },
  crt: { labelKey: 'coverFx.effect.crt', descKey: 'coverFx.effect.crtDesc', icon: 'system', duration: 780, fragment: CRT_BODY },
  inkBloom: { labelKey: 'coverFx.effect.inkBloom', descKey: 'coverFx.effect.inkBloomDesc', icon: 'eyedropper', duration: 1100, fragment: INKBLOOM_BODY },
  bassPulse: { labelKey: 'coverFx.effect.bassPulse', descKey: 'coverFx.effect.bassPulseDesc', icon: 'volume', duration: 640, fragment: BASSPULSE_BODY },
  waveform: { labelKey: 'coverFx.effect.waveform', descKey: 'coverFx.effect.waveformDesc', icon: 'music', duration: 720, fragment: WAVEFORM_BODY },
  prism: { labelKey: 'coverFx.effect.prism', descKey: 'coverFx.effect.prismDesc', icon: 'sun', duration: 700, fragment: PRISM_BODY },
  mercury: { labelKey: 'coverFx.effect.mercury', descKey: 'coverFx.effect.mercuryDesc', icon: 'merge', duration: 860, fragment: MERCURY_BODY },
  dust: { labelKey: 'coverFx.effect.dust', descKey: 'coverFx.effect.dustDesc', icon: 'filter', duration: 760, fragment: DUST_BODY },
  halftone: { labelKey: 'coverFx.effect.halftone', descKey: 'coverFx.effect.halftoneDesc', icon: 'copy', duration: 760, fragment: HALFTONE_BODY },
  slitscan: { labelKey: 'coverFx.effect.slitscan', descKey: 'coverFx.effect.slitscanDesc', icon: 'queue', duration: 700, fragment: SLITSCAN_BODY },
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
