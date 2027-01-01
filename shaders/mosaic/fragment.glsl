/* Мозаика.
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
}