/* Винил.
Обложка проворачивается как пластинка: угловой свип открывает
новую, канавки и два встречных блика живут только под колоколом,
бумажный лейбл в центре перекидывается раньше остального кадра.
key = a01*0.86 + r*0.14 ∈ [0,1] → th ∈ [-0.30,1.30], окно ±0.16:
-0.5 < -0.46 и 1.5 > 1.46 → края чисты. Порог статичен.
spin ∝ bell (0 на краях → выборка не тронута); канавки, блик,
лейбл-тон, ось и подсветка фронта тоже под bell. 2 сэмплера.
Шов atan — стартовая линия свипа (как у часовой шторки), не разрез:
порог монотонен, при p=-0.5/1.5 кадр чистый. */
void main() {
float p = uProgress;
float bell = uIntensity;
vec2 uv = vUv;
vec2 d = uv - 0.5;
float r = length(d);
float ang = atan(d.y + 0.00001, d.x + 0.00001) / 6.2831853;
float a01 = fract(ang + 0.25);
float key = clamp(a01 * 0.86 + clamp(r * 1.4142, 0.0, 1.0) * 0.14, 0.0, 1.0);
float th = mix(-0.30, 1.30, key);
float m = smoothstep(th - 0.16, th + 0.16, p);
/* Лейбл перекидывается первым — как смена пластинки на оси. */
float mLabel = smoothstep(-0.10, 0.42, p);
float label = 1.0 - smoothstep(0.13, 0.17, r);
m = mix(m, mLabel, label);
float spin = bell * 2.2;
vec2 uvF = clamp(coverUv(0.5 + rot2(spin) * d, uFromRes), 0.002, 0.998);
vec2 uvT = clamp(coverUv(0.5 + rot2(-spin * 0.55) * d, uToRes), 0.002, 0.998);
vec3 a = texture2D(uFrom, uvF).rgb;
vec3 b = texture2D(uTo, uvT).rgb;
vec3 c = mix(a, b, m);
/* Канавки: тонкие концентрические кольца вне лейбла. */
float groove = 0.5 + 0.5 * sin(r * 170.0);
float disc = smoothstep(0.16, 0.22, r);
c *= 1.0 - 0.10 * bell * groove * disc;
/* Анаморфный блик: два встречных светлых сектора, медленно ползут. */
float shine = pow(abs(sin(ang * 6.2831853 + uTime * 0.7)), 6.0);
c += vec3(0.85, 0.92, 1.0) * shine * disc * bell * 0.16;
/* Тёплая кромка фронта свипа. */
float edge = 1.0 - abs(m * 2.0 - 1.0);
c += vec3(1.0, 0.90, 0.66) * edge * bell * 0.14;
/* Лейбл: бумажный тон и тёмная ось-точка. */
c = mix(c, mix(vec3(0.93, 0.87, 0.74), c, 0.45), label * bell * 0.55);
float spindle = 1.0 - smoothstep(0.012, 0.028, r);
c = mix(c, vec3(0.08, 0.08, 0.09), spindle * bell * 0.9);
gl_FragColor = vec4(c, 1.0);
}