/* Чернила в воде.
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
}