/* Ртуть.
Пять арт-направленных капель жидкого металла ползут и сливаются
(дрейф центров под колоколом), поле F = Σ r²/(d²+eps) задаёт порядок
раскрытия: центры капель съедают старый кадр первыми. Хромовая кромка
(m ≈ 0.6): полосатое фейковое окружение, деформированное полем F,
серебряный тон + горячие блики pow(env, 8); впереди капли — тень
поверхностного натяжения, внутри кромки — преломление выборки.
key = 1 - clamp(F*0.5) ∈ [0,1] → th ∈ [-0.30, 1.30], окно ±0.12:
-0.5 < -0.42 и 1.5 > 1.42 → края чисты при ЛЮБОМ поле. Дрейф центров,
преломление, тень, хром и блики под bell (на краях центры статичны,
кадр чистый). 2 сэмплера + 2 liquidNoise (аргументы ≤ ~13); sin ≤ ~18. */
float blob(vec2 uv, vec2 c, float r) {
vec2 d = uv - c;
return r * r / (dot(d, d) + 0.0045);
}
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
/* Пять капель ртути ползут и сливаются (движение под колоколом). */
float t = uTime;
vec2 c0 = vec2(0.22, 0.30) + vec2(sin(t * 1.3), cos(t * 1.1)) * 0.035 * bell;
vec2 c1 = vec2(0.74, 0.24) + vec2(sin(t * 1.7 + 2.0), cos(t * 1.2 + 1.0)) * 0.035 * bell;
vec2 c2 = vec2(0.50, 0.62) + vec2(sin(t * 1.1 + 4.0), cos(t * 1.5 + 3.0)) * 0.045 * bell;
vec2 c3 = vec2(0.28, 0.80) + vec2(sin(t * 1.5 + 1.0), cos(t * 1.3 + 5.0)) * 0.035 * bell;
vec2 c4 = vec2(0.80, 0.74) + vec2(sin(t * 1.2 + 3.0), cos(t * 1.6 + 2.0)) * 0.035 * bell;
float F = blob(uv, c0, 0.16) + blob(uv, c1, 0.13) + blob(uv, c2, 0.20)
+ blob(uv, c3, 0.12) + blob(uv, c4, 0.15);
float key = 1.0 - clamp(F * 0.5, 0.0, 1.0);
float th = mix(-0.30, 1.30, key);
float m = smoothstep(th - 0.12, th + 0.12, p);
float rim = smoothstep(0.15, 0.60, m) * (1.0 - smoothstep(0.60, 0.95, m));
/* Преломление внутри металлической кромки. */
vec2 off = (vec2(liquidNoise(uv * 6.0 + 2.3), liquidNoise(uv * 6.0 + 7.1)) - 0.5) * 0.05 * rim * bell;
vec3 a = texture2D(uFrom, clamp(coverUv(uv + off, uFromRes), 0.002, 0.998)).rgb;
vec3 b = texture2D(uTo, clamp(coverUv(uv - off, uToRes), 0.002, 0.998)).rgb;
vec3 c = mix(a, b, m);
/* Тень поверхностного натяжения впереди капли. */
float ahead = (1.0 - m) * smoothstep(th - 0.28, th - 0.02, p);
c *= 1.0 - 0.18 * ahead * bell;
/* Хром: полосатое фейковое окружение, деформированное полем. */
float env = 0.5 + 0.5 * sin((uv.x + uv.y) * 9.0 + F * 5.0 + t * 1.5);
vec3 silver = vec3(0.82, 0.85, 0.90) * (0.55 + 0.45 * env);
c = mix(c, silver, rim * bell * 0.75);
c += vec3(1.0) * pow(env, 8.0) * rim * bell * 0.5;
gl_FragColor = vec4(c, 1.0);
}