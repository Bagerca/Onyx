// js/components/shaderTransition/core.js
/* ============================================================
ONYX · Shader Image Transition · СКЕЛЕТ (ядро, пишется руками).
Сюда переехало всё ОБЩЕЕ, что раньше лежало в effects.js вместе
с телами шейдеров: преамбула GLSL, константы выбора и фабрика
реестра. Сами эффекты живут ОТДЕЛЬНО (паттерн icons/):
shaders/<id>/fragment.glsl   тело эффекта (main + свои хелперы)
shaders/<id>/meta.json       labelKey / descKey / icon / duration
shaders/manifest.json        порядок ключей
scripts/shaders-build.mjs собирает их в ОДИН runtime-модуль
shaderTransition/effects.js (СГЕНЕРИРОВАННЫЙ, руками не править).
Один модуль намеренно: без бандлера N импортов = N запросов в
WebView — тот же аргумент, что у реестра иконок. Правка эффекта =
правка его папки + npm run shaders:build; код движка (gl.js,
фасад, prefs.js) и карточки настроек при этом НЕ меняются.
КОНТРАКТ ЭФФЕКТА (что скелет даёт телу и что требует взамен):
· юниформы: uFrom/uTo (sampler2D), uFromRes/uToRes (vec2),
uProgress (свип P_START..P_END = -0.5..1.5), uTime (сек),
uIntensity (колокол 0..1..0); varying vec2 vUv;
· хелперы преамбулы: coverUv / hash21 / liquidNoise / rot2 / luma;
· ОБЯЗАТЕЛЬНО: при uProgress=P_START кадр = чистый from, при
P_END = чистый to (на этом стоит мгновенная подмена img в
player/coverImage.js без шва); окно фронта указывай в комментарии
к fragment.glsl, как у существующих эффектов;
· ТОЧНОСТЬ mediump: шум только из liquidNoise с аргументом малого
порядка (< ~15); классический sin-хэш 43758 в mediump вырождается;
· тело НЕ объявляет uniform / precision / #version — их владеет
преамбула (сборщик это проверяет и отказывает).
Реестр любой длины: список чипов, превью и персист строятся из
SHADER_EFFECTS, поэтому новый эффект = новая папка с двумя файлами.
ИЗМЕНЕНО: DEFAULT_EFFECT 'liquid' → 'mosaic'. Эффекты liquid,
swirl и spiral удалены из реестра (папки shaders/liquid,
shaders/swirl, shaders/spiral сняты). Мозаика — самый дешёвый
эффект реестра (2 сэмплера + один шум), поэтому откат при отказе
компиляции (gl.ensure) и «Сбросить» в настройках теперь ведут на
неё. Миграция персиста НЕ нужна: prefs.readPref валидирует
сохранённый выбор через isSelectable и молча отдаёт дефолт для
удалённых ключей.
============================================================ */
export const DEFAULT_EFFECT = 'mosaic';
/* Выбираемый пункт «без шейдера»: GL-программы для него нет. */
export const NO_EFFECT = 'none';
/* Авторский диапазон длительности эффекта (мс). Фасад дополнительно
клампит снизу своим MIN_DURATION_MS и множит на темп из настроек. */
export const DURATION_MIN = 200;
export const DURATION_MAX = 4000;
/* Вершинный шейдер общий: fullscreen-quad, vUv с нулём внизу.
mediump объявлен явно — та же точность, что у vUv во фрагментной
преамбуле (рассинхрон точности varying = ошибка линковки на
строгих драйверах). */
export const VERT = [
  'precision mediump float;',
  'attribute vec2 aPos;',
  'varying vec2 vUv;',
  'void main() {',
  '  vUv = aPos * 0.5 + 0.5;',
  '  gl_Position = vec4(aPos, 0.0, 1.0);',
  '}',
].join('\n');
/* Общая преамбула фрагментного шейдера: точность, юниформы,
cover-кроп под квадратный хост и процедурный шум (без ассетов). */
export const FRAG_HEAD = [
  'precision mediump float;',
  'varying vec2 vUv;',
  'uniform sampler2D uFrom;',
  'uniform sampler2D uTo;',
  'uniform vec2 uFromRes;',
  'uniform vec2 uToRes;',
  'uniform float uProgress;',
  'uniform float uTime;',
  'uniform float uIntensity;',
  'vec2 coverUv(vec2 uv, vec2 res) {',
  '  float m = max(res.x, res.y);',
  '  vec2 s = res / m;',
  '  return (uv - 0.5) * s + 0.5;',
  '}',
  'float hash21(vec2 p) {',
  '  p = fract(p * vec2(234.34, 435.345));',
  '  p += dot(p, p + 34.23);',
  '  return fract(p.x * p.y);',
  '}',
  'float liquidNoise(vec2 p) {',
  '  vec2 i = floor(p);',
  '  vec2 f = fract(p);',
  '  f = f * f * (3.0 - 2.0 * f);',
  '  float a = hash21(i);',
  '  float b = hash21(i + vec2(1.0, 0.0));',
  '  float c = hash21(i + vec2(0.0, 1.0));',
  '  float d = hash21(i + vec2(1.0, 1.0));',
  '  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);',
  '}',
  'mat2 rot2(float a) {',
  '  float s = sin(a);',
  '  float c = cos(a);',
  '  return mat2(c, -s, s, c);',
  '}',
  'float luma(vec3 c) {',
  '  return dot(c, vec3(0.2126, 0.7152, 0.0722));',
  '}',
].join('\n');
/**
* Фабрика реестра — точка, к которой «применяются» эффекты.
* Сгенерированный effects.js зовёт её один раз со своей картой;
* контракт lookup-функций прежний 1:1 (effectMeta/selectableEffects/
* isSelectable), поэтому gl.js, prefs.js, фасад и карточка настроек
* не меняются. Чистая функция: DOM/Store/GL не знает.
* @param {Record<string,{labelKey:string,descKey:string,icon:string,duration:number,fragment:string}>} effects
*/
export function createRegistry(effects) {
  const map = (effects && typeof effects === 'object') ? effects : {};
  const own = name => Object.prototype.hasOwnProperty.call(map, name);
  return {
    /** Метаданные GL-эффекта или null (для 'none' метаданных нет). */
    effectMeta(name) { return own(name) ? map[name] : null; },
    /** Все выбираемые пункты: GL-эффекты + «без шейдера» последним. */
    selectableEffects() { return [...Object.keys(map), NO_EFFECT]; },
    /** Годится ли имя для выбора (защита персиста и публичного API). */
    isSelectable(name) { return name === NO_EFFECT || own(name); },
    /** Ключи GL-эффектов в порядке реестра (диагностика/превью). */
    ids() { return Object.keys(map); },
  };
}
// TODO: Future Enhancement — общие хелперы преамбулы (oklab-микс,
// directional blur) добавляются СЮДА, а не копией в тела эффектов.
export default {
  DEFAULT_EFFECT, NO_EFFECT, DURATION_MIN, DURATION_MAX,
  VERT, FRAG_HEAD, createRegistry,
};