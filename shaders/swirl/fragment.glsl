/* Вихрь.
   f = r * 1.30 ∈ [0, 0.919], окно ±0.26 → края чисты.
   Закрутка противоположная у from/to, амплитуда ∝ колоколу. */
void main() {
  float p = uProgress;
  float bell = uIntensity;
  vec2 uv = vUv;
  vec2 d = uv - 0.5;
  float r = length(d);
  float f = r * 1.30;
  float m = clamp(1.0 - smoothstep(p - 0.26, p + 0.26, f), 0.0, 1.0);
  float ang = bell * 2.35 * (1.0 - smoothstep(0.0, 0.72, r));
  vec2 uvF = clamp(coverUv(0.5 + rot2(ang) * d, uFromRes), 0.002, 0.998);
  vec2 uvT = clamp(coverUv(0.5 + rot2(-ang) * d, uToRes), 0.002, 0.998);
  float ca = 0.008 * bell;
  vec3 fromC = texture2D(uFrom, uvF).rgb;
  vec3 toC = texture2D(uTo, uvT).rgb;
  vec3 col = mix(fromC, toC, m);
  float edge = 1.0 - abs(m * 2.0 - 1.0);
  col += vec3(0.09, 0.07, 0.14) * edge * bell;
  col += vec3(0.05, 0.06, 0.10) * ca * 6.0 * edge;
  gl_FragColor = vec4(col, 1.0);
}