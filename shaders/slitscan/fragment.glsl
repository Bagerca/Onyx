/* Слайд-скан.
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
}