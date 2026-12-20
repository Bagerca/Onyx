// js/views/settingsView.js
/* ============================================================
ONYX · Настройки — тонкий оркестратор реестра секций.
Порядок и состав — в settings/sections.js; каждый раздел —
отдельный файл с контрактом { el, destroy }. Оркестратор про
содержимое секций ничего не знает: новая секция = один файл +
одна запись в реестре. Версия и сброс хранилища живут в секциях
(единственный источник правды, без дублирования).
ИЗМЕНЕНО (рефакторинг вида): добавлена шапка экрана (заголовок +
подзаголовок) перед скроллом; инлайн padding-top скролла убран —
отступ теперь даёт шапка, двойного источника нет.
============================================================ */
import { SECTIONS } from './settings/sections.js';
import { esc } from '../utils/helpers.js';
import { t } from '../utils/strings.js';
export function mount(outlet) {
const view = document.createElement('section');
view.className = 'view settings-view';
view.innerHTML = `
<header class="view-head settings-head">
<div class="grow">
<h1 class="view-title">${esc(t('settings.title'))}</h1>
<div class="view-sub">${esc(t('settings.subtitle'))}</div>
</div>
</header>`;
const scroll = document.createElement('div');
scroll.className = 'view-scroll';
view.appendChild(scroll);
const instances = [];
for (const s of SECTIONS) {
try {
const inst = s.create();
scroll.appendChild(inst.el);
instances.push(inst);
} catch (e) {
console.error('[Settings] секция «' + s.id + '» не создана', e);
}
}
outlet.appendChild(view);
return () => {
for (const inst of instances) {
try { if (inst.destroy) inst.destroy(); } catch (e) { console.warn('[Settings] destroy', e); }
}
};
}