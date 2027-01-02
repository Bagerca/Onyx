/* Осциллограмма.
Фронт раскрытия — живая трасса: три гармоники под огибающей всплеска
(env = sin(x·π) гасит wiggle у краёв кадра). Новая обложка прорастает
СНИЗУ до линии; фосфорный луч (exp(-dl²·900)) + мягкое свечение +
trailing echo рисуют трассу, луч тянет пиксели к линии.
line = p + shape·env·0.18·bell ∈ [p-0.18, p+0.18]; окно ±0.10:
при p=-0.5 верхняя кромка line+0.10 ≤ -0.22 < 0 → m=0 (чистый from);
при p=1.5 нижняя кромка ≥ 1.22 > 1 → m=1 (чистый to). Скорость свипа
≈2.8/с ≪ скорости wiggle (≤0.5/с) — раскрытие монотонное. Луч, свечение,
echo и pull под колоколом. 2 сэмплера, без hash; sin-аргументы ≤ ~57
(прецедент glitch/crt: 126). */
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
float x = uv.x;
/* Осциллограмма: три гармоники под огибающей всплеска. */
float ph = uTime * 2.2;
float shape = sin(x * 12.566 + ph) * 0.55
+ sin(x * 31.416 - ph * 1.7) * 0.30
+ sin(x * 56.549 + ph * 0.6) * 0.15;
float env = sin(x * 3.14159);
float line = p + shape * env * 0.18 * bell;
float m = 1.0 - smoothstep(line - 0.10, line + 0.10, uv.y);
/* Луч тянет пиксели к трассе. */
float dl = abs(uv.y - line);
float pull = exp(-dl * dl * 160.0) * bell;
vec2 off = vec2(0.0, pull * 0.035);
vec3 a = texture2D(uFrom, clamp(coverUv(uv + off, uFromRes), 0.002, 0.998)).rgb;
vec3 b = texture2D(uTo, clamp(coverUv(uv - off, uToRes), 0.002, 0.998)).rgb;
vec3 c = mix(a, b, m);
/* Фосфорный луч трассы + мягкое свечение + trailing echo. */
float beam = exp(-dl * dl * 900.0) * bell;
float glow = exp(-dl * dl * 90.0) * bell;
float dl2 = abs(uv.y - (line - 0.12 * bell));
float echo = exp(-dl2 * dl2 * 400.0) * bell;
vec3 scope = vec3(0.40, 1.0, 0.60);
c += scope * (beam * 0.85 + glow * 0.22 + echo * 0.30);
gl_FragColor = vec4(c, 1.0);
}