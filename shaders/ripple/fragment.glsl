/* Круговая волна.
   front = r ∈ [0, 0.707], окно ±0.22: при p=-0.5 wave=1 (m=0),
   при p=1.5 wave=0 (m=1). Кольцо смещения затухает по гауссиане. */
void main() {
  float p = uProgress;
  float bell = uIntensity;
  vec2 uv = vUv;
  vec2 d = uv - 0.5;
  float r = length(d);
  vec2 dir = d / max(r, 0.0001);
  float wave = smoothstep(p - 0.22, p + 0.22, r);
  float m = clamp(1.0 - wave, 0.0, 1.0);
  float q = (r - p) * 6.0;
  float ring = exp(-q * q) * bell;
  vec2 off = dir * ring * 0.055;
  vec2 uvF = clamp(coverUv(uv + off, uFromRes), 0.002, 0.998);
  vec2 uvT = clamp(coverUv(uv - off, uToRes), 0.002, 0.998);
  float ca = 0.010 * ring;
  vec3 fromC = vec3(
    texture2D(uFrom, clamp(uvF + dir * ca, 0.002, 0.998)).r,
    texture2D(uFrom, uvF).g,
    texture2D(uFrom, clamp(uvF - dir * ca, 0.002, 0.998)).b);
  vec3 toC = vec3(
    texture2D(uTo, clamp(uvT - dir * ca, 0.002, 0.998)).r,
    texture2D(uTo, uvT).g,
    texture2D(uTo, clamp(uvT + dir * ca, 0.002, 0.998)).b);
  vec3 col = mix(fromC, toC, m);
  col += vec3(0.10, 0.13, 0.18) * ring * 0.85;
  gl_FragColor = vec4(col, 1.0);
}