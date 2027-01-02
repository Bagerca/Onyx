/* Бас-импульс.
Раскрытие КВАНТОВАННЫМИ кольцами (floor по радиусу) — новая обложка
проступает скачками, как удары саба, а не плавной водой. Два гауссовых
удара в середине перехода сжимают кадр (насос) и поднимают яркость;
жёсткие кольца ударной волны бегут наружу (pow от fract — тонкий фронт).
key ∈ {0..1} → th ∈ [-0.30, 1.30], окно ±0.12: -0.5 < -0.42 и
1.5 > 1.42 → края чисты. Насос, кольца, подъём и кромка умножены на
колокол bell (hit сам ≈0 на краях, bell страхует) — протокол мгновенной
подмены img в player/coverImage.js не нарушен. 2 сэмплера, без hash. */
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
vec2 d = uv - 0.5;
float r = length(d);
vec2 dir = d / max(r, 0.0001);
/* Квантованный радиус: раскрытие скачет кольцами. */
float key = clamp(r / 0.7071, 0.0, 1.0);
key = floor(key * 6.0 + 0.5) / 6.0;
float th = mix(-0.30, 1.30, key);
float m = smoothstep(th - 0.12, th + 0.12, p);
/* Два удара в середине перехода (t = 0..1). */
float t = clamp((p + 0.5) * 0.5, 0.0, 1.0);
float h1 = (t - 0.32) * 9.0;
float h2 = (t - 0.66) * 9.0;
float hit = (exp(-h1 * h1) + exp(-h2 * h2)) * bell;
/* Насос: кадр сжимается на ударе и отпускает. */
float pump = 1.0 - 0.055 * hit;
vec2 uvS = 0.5 + d * pump;
/* Жёсткие кольца ударной волны бегут наружу. */
float ring = pow(fract(r * 8.0 - p * 3.0), 6.0) * bell;
ring *= 1.0 - smoothstep(0.35, 0.72, r);
vec2 off = dir * ring * 0.028;
vec3 a = texture2D(uFrom, clamp(coverUv(uvS + off, uFromRes), 0.002, 0.998)).rgb;
vec3 b = texture2D(uTo, clamp(coverUv(uvS - off, uToRes), 0.002, 0.998)).rgb;
vec3 c = mix(a, b, m);
c *= 1.0 + 0.20 * hit;
c += vec3(1.0, 0.60, 0.28) * ring * 0.55;
/* Тёмная кромка фронта — удар читается и на светлой обложке. */
float edge = 1.0 - abs(m * 2.0 - 1.0);
c *= 1.0 - 0.16 * edge * bell;
gl_FragColor = vec4(c, 1.0);
}