/* Жалюзи.
   Диагональные ламели. Порог th ∈ [-0.30, 1.12], окно ±0.16:
   -0.5 < -0.46 и 1.5 > 1.28 → края чисты. Сжатие ламели ∝ колоколу,
   на краях squeeze=1 → uvS = uv. */
void main() {
  float p = uProgress;
  float bell = uIntensity;
  vec2 uv = vUv;
  float slats = 9.0;
  vec2 axis = normalize(vec2(0.62, 0.40));
  float along = dot(uv, axis);
  float s = along * slats;
  float idx = floor(s);
  float local = fract(s);
  float maxS = slats * 1.3868;
  float delay = clamp(idx / maxS, 0.0, 1.0);
  float th = mix(-0.30, 1.12, delay);
  float m = smoothstep(th - 0.16, th + 0.16, p);
  float turn = 1.0 - abs(m * 2.0 - 1.0);
  float squeeze = 1.0 - 0.82 * bell * turn;
  float local2 = 0.5 + (local - 0.5) / max(squeeze, 0.18);
  vec2 uvS = uv + axis * ((local2 - local) / slats);
  vec3 a = texture2D(uFrom, clamp(coverUv(uvS, uFromRes), 0.002, 0.998)).rgb;
  vec3 b = texture2D(uTo, clamp(coverUv(uvS, uToRes), 0.002, 0.998)).rgb;
  vec3 col = mix(a, b, m);
  col *= 1.0 - 0.34 * bell * turn;
  float seam = (1.0 - smoothstep(0.0, 0.05, min(local, 1.0 - local))) * bell;
  col += vec3(0.34, 0.40, 0.52) * seam * 0.28;
  gl_FragColor = vec4(col, 1.0);
}