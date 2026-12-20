// js/views/settings/sections/aboutSection.js
/* ============================================================
ONYX · Секция «О приложении»: бренд, версия из config.js
(единственный источник), чипы технологий.
ИЗМЕНЕНО (рефакторинг вида): иконка шапки карточки.
============================================================ */
import { APP_NAME, APP_VERSION } from '../../../config.js';
import { sectionCard, chipsRow } from '../../../components/controls.js';
import { icon } from '../../../utils/icons.js';
import { esc } from '../../../utils/helpers.js';
import { t } from '../../../utils/strings.js';
export function create() {
const card = sectionCard(t('settings.about'), 'logo');
const row = document.createElement('div');
row.className = 'set-row';
row.innerHTML = `
<span class="brand-mark">${icon('logo')}</span>
<div class="set-row-main"><div class="set-row-name brand-name">${esc(APP_NAME.toUpperCase())}</div>
<div class="set-row-desc">${esc(t('settings.aboutText'))}</div></div>
<span class="muted mono">${esc(t('settings.version'))} ${esc(APP_VERSION)}</span>`;
card.add(row, chipsRow(['HTML5', 'Capacitor', 'FFmpeg.wasm', 'IndexedDB']));
return { el: card.el, destroy() {} };
}