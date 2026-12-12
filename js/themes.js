/* ============================================================
   ONYX · Реестр скинов + плотность интерфейса.
   Плотность: auto (CSS-медиазапросы), comfortable, compact.
   ============================================================ */
export const THEMES = [
  { id: 'onyx-green', nameKey: 'theme.onyx', href: 'css/themes/onyx-green.css' }
  // TODO: Future Enhancement — новые скины добавляются одной строкой + CSS-файлом
];
export const DENSITIES = ['auto', 'comfortable', 'compact'];

const mq = window.matchMedia('(prefers-color-scheme: dark)');
let systemListener = null;

export function resolveMode(mode) { return mode === 'system' ? (mq.matches ? 'dark' : 'light') : mode; }

export function applyTheme(themeId, mode) {
  const theme = THEMES.find(t => t.id === themeId) || THEMES[0];
  if (!document.querySelector(`link[data-skin="${theme.id}"]`)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet'; link.href = theme.href; link.dataset.skin = theme.id;
    document.head.appendChild(link);
  }
  const resolved = resolveMode(mode);
  document.documentElement.dataset.theme = theme.id;
  document.documentElement.dataset.mode = resolved;
  requestAnimationFrame(() => {
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && bg) meta.content = bg;
  });
  if (systemListener) { mq.removeEventListener('change', systemListener); systemListener = null; }
  if (mode === 'system') { systemListener = () => applyTheme(theme.id, 'system'); mq.addEventListener('change', systemListener); }
  console.log(`[Theme] ${theme.id} / ${resolved}`);
}
export function applyDensity(density) {
  const d = DENSITIES.includes(density) ? density : 'auto';
  document.documentElement.dataset.density = d;
  window.dispatchEvent(new CustomEvent('onyx:density', { detail: { density: d } }));
  console.log(`[Theme] плотность: ${d}`);
}