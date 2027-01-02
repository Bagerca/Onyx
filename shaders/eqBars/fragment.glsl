/* Эквалайзер.
LED-столбцы растут снизу вверх со стаггером, сегменты вспыхивают
при переключении: зелёный низ → янтарная середина → красный верх,
пиковый колпачок бежит по кромке.
key = segY*0.78 + hash(col)*0.22 ∈ [0,1] → th ∈ [-0.30,1.30],
окно ±0.14: -0.5 < -0.44 и 1.5 > 1.44 → края чисты.
Порог СТАТИЧЕН (раскрытие монотонное); свечение фронтов, LED-тон,
колпачок и тёмная сетка сегментов умножены на колокол bell
(0 на краях). Выборка без искажений — 2 сэмплера, дешёвый класс. */
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
float cols = 14.0;
float segs = 12.0;
float col = floor(uv.x * cols);
float cn = hash21(vec2(col * 0.71, 3.3));
float segY = floor(uv.y * segs) / segs;
float key = clamp(segY * 0.78 + cn * 0.22, 0.0, 1.0);
float th = mix(-0.30, 1.30, key);
float m = smoothstep(th - 0.14, th + 0.14, p);
vec3 a = texture2D(uFrom, clamp(coverUv(uv, uFromRes), 0.002, 0.998)).rgb;
vec3 b = texture2D(uTo, clamp(coverUv(uv, uToRes), 0.002, 0.998)).rgb;
vec3 c = mix(a, b, m);
/* Фронт сегмента вспыхивает цветом LED-метра по высоте. */
float edge = 1.0 - abs(m * 2.0 - 1.0);
vec3 led = mix(vec3(0.16, 0.95, 0.36), vec3(1.0, 0.76, 0.16), smoothstep(0.34, 0.62, uv.y));
led = mix(led, vec3(1.0, 0.22, 0.18), smoothstep(0.66, 0.90, uv.y));
c += led * edge * bell * 0.55;
/* Пиковый колпачок: тонкая яркая линия у самой кромки столбца. */
float cap = smoothstep(0.30, 0.48, m) * (1.0 - smoothstep(0.48, 0.60, m));
c += vec3(0.90, 1.0, 0.95) * cap * bell * 0.30;
/* Тёмные зазоры сегментов и столбцов — графика LED-панели. */
vec2 f = vec2(fract(uv.x * cols), fract(uv.y * segs));
float gap = 1.0 - smoothstep(0.0, 0.10, min(f.x, 1.0 - f.x));
gap = max(gap, 1.0 - smoothstep(0.0, 0.16, min(f.y, 1.0 - f.y)));
c *= 1.0 - 0.28 * gap * bell;
gl_FragColor = vec4(c, 1.0);
}