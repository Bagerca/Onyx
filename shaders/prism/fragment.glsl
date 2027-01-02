/* Призма.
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
}