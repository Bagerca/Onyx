/* Помехи.
   f = uv.x*0.55 + шум*0.45 ∈ [0,1], окно ±0.24 → края чисты.
   Слайсы, RGB-сдвиг и скан-линии живут только под колоколом. */
void main() {
  float p = uProgress;
  float bell = uIntensity;
  vec2 uv = vUv;
  float rows = 26.0;
  float row = floor(uv.y * rows);
  float rn = liquidNoise(vec2(row * 0.37, floor(uTime * 11.0) * 0.13) + 1.3);
  float slice = (rn - 0.5) * 0.15 * bell;
  float jitter = step(0.74, rn) * (rn - 0.74) * 0.85 * bell;
  vec2 uvS = uv + vec2(slice + jitter, 0.0);
  float f = uv.x * 0.55 + rn * 0.45;
  float m = clamp(1.0 - smoothstep(p - 0.24, p + 0.24, f), 0.0, 1.0);
  float ca = 0.018 * bell;
  vec2 uvF = clamp(coverUv(uvS, uFromRes), 0.002, 0.998);
  vec2 uvT = clamp(coverUv(uvS, uToRes), 0.002, 0.998);
  vec3 a = vec3(
    texture2D(uFrom, clamp(uvF + vec2(ca, 0.0), 0.002, 0.998)).r,
    texture2D(uFrom, uvF).g,
    texture2D(uFrom, clamp(uvF - vec2(ca, 0.0), 0.002, 0.998)).b);
  vec3 b = vec3(
    texture2D(uTo, clamp(uvT - vec2(ca, 0.0), 0.002, 0.998)).r,
    texture2D(uTo, uvT).g,
    texture2D(uTo, clamp(uvT + vec2(ca, 0.0), 0.002, 0.998)).b);
  vec3 col = mix(a, b, m);
  col += vec3(0.05 * bell * sin(uv.y * 120.0 + uTime * 18.0));
  float flash = step(0.93, rn) * bell;
  col += vec3(0.16, 0.72, 0.86) * flash * 0.22;
  gl_FragColor = vec4(col, 1.0);
}