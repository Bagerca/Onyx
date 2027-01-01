/* Спираль.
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
}