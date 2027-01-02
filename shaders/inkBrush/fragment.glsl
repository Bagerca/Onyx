/* Чернильная кисть v3 — ОДИН непрерывный мазок вместо трёх полос.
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
}