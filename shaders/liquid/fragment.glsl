/* Жидкая волна (исходный эффект, поведение не менялось).
   front = uv.x + шум ∈ ~[-0.175, 1.175], окно ±0.28 → края чисты. */
void main() {
  float p = uProgress;
  float bell = uIntensity;
  vec2 uv = vUv;
  float n1 = liquidNoise(uv * 5.0 + vec2(uTime * 0.7, -uTime * 0.5));
  float n2 = liquidNoise(uv * 9.0 - vec2(uTime * 0.6, uTime * 0.4));
  vec2 warp = (vec2(n1, n2) - 0.5) * 0.22 * bell;
  float front = uv.x + (n1 - 0.5) * 0.35;
  float wave = smoothstep(p - 0.28, p + 0.28, front);
  float m = clamp(1.0 - wave, 0.0, 1.0);
  vec2 uvF = clamp(coverUv(uv + warp * (0.4 + 0.6 * m), uFromRes), 0.002, 0.998);
  vec2 uvT = clamp(coverUv(uv - warp * (0.4 + 0.6 * (1.0 - m)), uToRes), 0.002, 0.998);
  float ca = 0.012 * bell;
  vec3 fromC = vec3(
    texture2D(uFrom, uvF + vec2(ca, 0.0)).r,
    texture2D(uFrom, uvF).g,
    texture2D(uFrom, uvF - vec2(ca, 0.0)).b);
  vec3 toC = vec3(
    texture2D(uTo, uvT - vec2(ca, 0.0)).r,
    texture2D(uTo, uvT).g,
    texture2D(uTo, uvT + vec2(ca, 0.0)).b);
  vec3 col = mix(fromC, toC, m);
  float edge = 1.0 - abs(m * 2.0 - 1.0);
  col += vec3(0.06) * edge * bell;
  gl_FragColor = vec4(col, 1.0);
}