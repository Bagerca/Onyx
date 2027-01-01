/* Световая шторка.
   front = uv.x + наклон ∈ [-0.09, 1.09], окно ±0.14 → края чисты.
   По шву — короткий световой залп и толчок пикселей. */
void main() {
  float p = uProgress;
  float bell = uIntensity;
  vec2 uv = vUv;
  float front = uv.x + (uv.y - 0.5) * 0.18;
  float m = clamp(1.0 - smoothstep(p - 0.14, p + 0.14, front), 0.0, 1.0);
  float q = (front - p) * 9.0;
  float seam = exp(-q * q) * bell;
  vec2 push = vec2(0.05 * seam, 0.0);
  vec2 uvF = clamp(coverUv(uv + push, uFromRes), 0.002, 0.998);
  vec2 uvT = clamp(coverUv(uv - push, uToRes), 0.002, 0.998);
  float ca = 0.014 * seam;
  vec3 fromC = vec3(
    texture2D(uFrom, clamp(uvF + vec2(ca, 0.0), 0.002, 0.998)).r,
    texture2D(uFrom, uvF).g,
    texture2D(uFrom, clamp(uvF - vec2(ca, 0.0), 0.002, 0.998)).b);
  vec3 toC = vec3(
    texture2D(uTo, clamp(uvT - vec2(ca, 0.0), 0.002, 0.998)).r,
    texture2D(uTo, uvT).g,
    texture2D(uTo, clamp(uvT + vec2(ca, 0.0), 0.002, 0.998)).b);
  vec3 col = mix(fromC, toC, m);
  col += vec3(0.55, 0.62, 0.78) * seam * 0.38;
  gl_FragColor = vec4(col, 1.0);
}