/* Полутон — печатный растр.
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
}