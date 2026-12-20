// js/utils/brandIcon.js
/* ============================================================
ONYX · Знак бренда в цвет активной темы.
Единственный владелец favicon: собирает data-URI из ТОКЕНОВ
(--accent для знака, --bg для внутреннего выреза) и пишет
<link rel="icon">. Геометрия повторяет icons.logo и статический
favicon из index.html — форма не меняется, меняется только цвет.

Зачем: статический favicon в index.html зашит литералом и не
знает о теме. При Onyx Adaptive вкладка браузера оставалась
неоновой, а приложение графитовым. Теперь иконка вкладки
перекрашивается вместе с темой и режимом (вызов из applyTheme).

Нативная launcher-иконка Android статична по природе платформы:
она сделана нейтральной (native-res/drawable) и тонируется
системными тематическими иконками Android 13+. Этот модуль
отвечает за веб-поверхности: вкладку браузера и dev-режим.
============================================================ */
import { readCssVar } from './loader.js';

let lastHref = '';

/** Знак: скруглённый квадрат + внутренний вырез цветом фона. */
function markSvg(mark, bg) {
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
    '<rect x="2" y="2" width="20" height="20" rx="6" fill="' + mark + '"/>' +
    '<rect x="9" y="9" width="6" height="6" rx="2" fill="' + bg + '"/>' +
    '</svg>';
}

/** data-URI знака в текущих токенах темы. */
export function brandIconUri() {
  const mark = readCssVar('--accent', '#D6D6DC');
  const bg = readCssVar('--bg', '#0A0A0B');
  return 'data:image/svg+xml,' + encodeURIComponent(markSvg(mark, bg));
}

/**
 * Перекрасить favicon под активную тему.
 * @returns {boolean} true — иконка обновлена.
 */
export function paintFavicon() {
  try {
    const href = brandIconUri();
    if (href === lastHref) return false;
    let link = document.querySelector('link[rel="icon"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.type = 'image/svg+xml';
    link.href = href;
    lastHref = href;
    console.log('[Brand] favicon в цвет темы:', readCssVar('--accent', '#D6D6DC'));
    return true;
  } catch (e) {
    console.warn('[Brand] favicon не обновлён:', e && e.message);
    return false;
  }
}

// TODO: Future Enhancement — тот же знак для PWA-манифеста и
// shortcuts, если появится установка веб-версии.
export default { brandIconUri, paintFavicon };