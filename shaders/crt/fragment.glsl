/* Кинескоп.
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
}