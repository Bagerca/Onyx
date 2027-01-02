/* Помехи v2 — цифровой срыв сигнала.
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
}