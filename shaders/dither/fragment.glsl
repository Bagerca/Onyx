/* Дизеринг.
Упорядоченная матрица Байера 8×8 (рекурсия B2 через mod/floor,
без битовых операций — GLSL ES 1.00): пиксель-блоки перекидываются
по точному ретро-паттерну, в середине — постеризация и короткая
1-битная вспышка палитры. Ни одного шума: 2 сэмплера, самый
дешёвый эффект реестра.
bayer ∈ (0,1) → th ∈ (-0.29,1.29), окно ±0.10 → края чисты.
Порог статичен; пикселизация выборки, постеризация и duo-вспышка
под колоколом (duo — под bell², живёт только в середине). */
float b2(float x, float y) {
return mod(3.0 * x + 2.0 * y, 4.0);
}
float bayer8(vec2 c) {
vec2 c0 = mod(c, 2.0);
vec2 c1 = mod(floor(c / 2.0), 2.0);
vec2 c2 = mod(floor(c / 4.0), 2.0);
return (16.0 * b2(c0.x, c0.y) + 4.0 * b2(c1.x, c1.y) + b2(c2.x, c2.y) + 0.5) / 64.0;
}
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
float grid = 56.0;
vec2 cell = floor(uv * grid);
float key = bayer8(cell);
float th = mix(-0.30, 1.30, key);
float m = smoothstep(th - 0.10, th + 0.10, p);
/* Пикселизация под колоколом: на краях sampleUv = uv. */
vec2 s = mix(uv, (cell + 0.5) / grid, bell * 0.85);
vec3 a = texture2D(uFrom, clamp(coverUv(s, uFromRes), 0.002, 0.998)).rgb;
vec3 b = texture2D(uTo, clamp(coverUv(s, uToRes), 0.002, 0.998)).rgb;
vec3 c = mix(a, b, m);
/* Ретро-графика: 4 уровня, затем 1-битная duo-палитра в пике. */
c = mix(c, floor(c * 4.0 + 0.5) / 4.0, bell * 0.45);
float bit = step(0.5, luma(c));
vec3 duo = mix(vec3(0.07, 0.10, 0.08), vec3(0.62, 0.94, 0.55), bit);
c = mix(c, duo, bell * bell * 0.5);
gl_FragColor = vec4(c, 1.0);
}