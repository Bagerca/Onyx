/* Тление.
   Порог по двухоктавному шуму th ∈ [-0.28, 1.28], окно ±0.10:
   -0.5 < -0.38 и 1.5 > 1.38 → края чисты. Кромка — горячий уголь. */
void main() {
  float p = uProgress;
  float bell = uIntensity;
  vec2 uv = vUv;
  float n = liquidNoise(uv * 4.5) * 0.65 + liquidNoise(uv * 11.0) * 0.35;
  float th = mix(-0.28, 1.28, n);
  float m = smoothstep(th - 0.10, th + 0.10, p);
  float edge = 1.0 - abs(m * 2.0 - 1.0);
  float heat = edge * bell;
  vec2 lift = vec2(0.0, -0.022 * heat);
  vec3 a = texture2D(uFrom, clamp(coverUv(uv + lift, uFromRes), 0.002, 0.998)).rgb;
  vec3 b = texture2D(uTo, clamp(coverUv(uv - lift, uToRes), 0.002, 0.998)).rgb;
  vec3 col = mix(a, b, m);
  col *= 1.0 - 0.20 * heat;
  vec3 ember = mix(vec3(1.0, 0.38, 0.08), vec3(1.0, 0.88, 0.52), edge);
  col += ember * heat * 0.60;
  gl_FragColor = vec4(col, 1.0);
}