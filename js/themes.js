/* ============================================================
ONYX · Реестр скинов + плотность интерфейса.
ОПТИМИЗАЦИЯ: theme-color читается из кэша, а не через
getComputedStyle+rAF на каждое применение темы (applyTheme
зовётся при любом изменении настроек оформления).
Слушатель системной темы не дублируется.
НОВОЕ: скин «Onyx Adaptive» — нейтральный акцент вне плеера;
персональный цвет трека/обложки ставится скоуп-переменными
(utils/accentPalette.js) поверх этого скина. ADAPTIVE_THEME_ID —
единственный источник id для потребителей (плеер/коллекции).
============================================================ */
export const ADAPTIVE_THEME_ID = 'onyx-adaptive';
export const THEMES = [
{ id: 'onyx-green', nameKey: 'theme.onyx', href: 'css/themes/onyx-green.css' },
{ id: ADAPTIVE_THEME_ID, nameKey: 'theme.adaptive', href: 'css/themes/onyx-adaptive.css' }
// TODO: Future Enhancement — новые скины добавляются одной строкой + CSS-файлом
];
export const DENSITIES = ['auto', 'comfortable', 'compact'];
const mq = window.matchMedia('(prefers-color-scheme: dark)');
let systemListener = null;
let lastApplied = '';
const bgCache = new Map();
export function resolveMode(mode) { return mode === 'system' ? (mq.matches ? 'dark' : 'light') : mode; }
function paintMetaTheme(key) {
const meta = document.querySelector('meta[name="theme-color"]');
if (!meta) return;
if (bgCache.has(key)) { meta.content = bgCache.get(key); return; }
requestAnimationFrame(() => {
const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
if (bg) { bgCache.set(key, bg); meta.content = bg; }
});
}
export function applyTheme(themeId, mode) {
const theme = THEMES.find(t => t.id === themeId) || THEMES[0];
if (!document.querySelector(`link[data-skin="${theme.id}"]`)) {
const link = document.createElement('link');
link.rel = 'stylesheet'; link.href = theme.href; link.dataset.skin = theme.id;
document.head.appendChild(link);
}
const resolved = resolveMode(mode);
const key = theme.id + ':' + resolved;
if (key !== lastApplied) {
lastApplied = key;
document.documentElement.dataset.theme = theme.id;
document.documentElement.dataset.mode = resolved;
paintMetaTheme(key);
console.log(`[Theme] ${theme.id} / ${resolved}`);
}
if (systemListener) { mq.removeEventListener('change', systemListener); systemListener = null; }
if (mode === 'system') {
systemListener = () => applyTheme(theme.id, 'system');
mq.addEventListener('change', systemListener);
}
}
export function applyDensity(density) {
const d = DENSITIES.includes(density) ? density : 'auto';
if (document.documentElement.dataset.density === d) return;
document.documentElement.dataset.density = d;
window.dispatchEvent(new CustomEvent('onyx:density', { detail: { density: d } }));
console.log(`[Theme] плотность: ${d}`);
}