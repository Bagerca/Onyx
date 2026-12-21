// js/components/select.js
/* ============================================================
ONYX · ЕДИНОЕ ядро стилизованного select (партия W2).
Выделено из controls.selectRow: разметка триггера/меню, покраска
значения, клавиатура и жизненный цикл dropdown были заперты внутри
строки настроек, поэтому триммер (формат) и mergeDialog (имя)
оставались на нативных <select> — системный пикер Android выбивался
из языка приложения.
Теперь ядро одно, а обвязки две:
· controls.selectRow  — строка настроек (.set-row + set-control);
· createSelect напрямую — поле формы (.field) в триммере/диалоге.
Классы прежние (.ctl-select*), CSS приложения не меняется.
КЛИППИНГ В МОДАЛКЕ (главная ловушка):
меню absolute внутри якоря режется ЛЮБЫМ overflow-предком.
.modal-body имеет overflow-y:auto + overflow-x:hidden → клип по
обеим осям, и меню «Отображаемое имя» обрезалось краем тела
диалога. Поэтому портал включается опцией portal:true: узел меню
уезжает в сам <dialog> (top-layer, не прячется за модалкой) и
позиционируется fixed — см. dropdown.js. В обычном скролле экрана
('.view-scroll') портал не нужен: boundary совпадает с клипом и
меню само уходит вверх, как в настройках.
Контракт: createSelect({options, value, onChange, label, boundary,
portal, className, minH, maxH}) → {
el, value (get/set), set(v), setOptions(list, v),
disabled (get/set), focus(), open(), close(), destroy() }.
value/disabled — аксессоры: вызывающий код, писавший
`el.value` и `el.disabled = …` для нативного select, не меняется.
set/setOptions НЕ эмитят onChange (как и прежний selectRow.set).
destroy() ОБЯЗАТЕЛЕН: инстанс dropdown живёт в глобальном реестре
и держит document-слушатели.
============================================================ */
import { icon } from '../utils/icons.js';
import { esc } from '../utils/helpers.js';
import { createDropdown } from './dropdown.js';

/**
* @param {Object} o
* @param {Array<{value:any,label:string}>} [o.options]
* @param {any} [o.value]
* @param {(v:any)=>void} [o.onChange]
* @param {string} [o.label]      aria-label триггера и меню
* @param {string|HTMLElement|null} [o.boundary] скролл-контейнер
* @param {boolean} [o.portal]    меню вне клипа предков (модалки)
* @param {string} [o.className]  доп. класс обёртки (set-control)
*/
export function createSelect({
options = [],
value = null,
onChange = () => {},
label = '',
boundary = null,
portal = false,
className = '',
minH = 132,
maxH = 264,
} = {}) {
const wrap = document.createElement('div');
wrap.className = 'ctl-select' + (className ? ' ' + className : '');

const trigger = document.createElement('button');
trigger.type = 'button';
trigger.className = 'ctl-select-trigger';
trigger.setAttribute('aria-haspopup', 'listbox');
trigger.setAttribute('aria-expanded', 'false');
trigger.setAttribute('aria-label', label);
trigger.innerHTML = `<span class="ctl-select-value"></span><span class="ctl-select-caret" aria-hidden="true">${icon('chevronRight')}</span>`;

const menu = document.createElement('div');
menu.className = 'ctl-select-menu hidden';
menu.setAttribute('role', 'listbox');
menu.setAttribute('aria-label', label);

const list = document.createElement('div');
list.className = 'ctl-select-list';
menu.appendChild(list);
wrap.appendChild(trigger);
wrap.appendChild(menu);

const valueEl = trigger.querySelector('.ctl-select-value');
let opts = Array.isArray(options) ? options.slice() : [];
let cur = value;
let alive = true;

function labelOf(v) {
const o = opts.find(x => x.value === v);
return o ? o.label : String(v ?? '');
}
function paint() { valueEl.textContent = labelOf(cur); }

const dd = createDropdown({
root: wrap,
anchor: wrap,
menu,
list,
boundary,
portal,
minH,
maxH,
renderItem: (o, active) => `
<button type="button" class="ctl-select-opt${o.value === cur ? ' is-selected' : ''}${active ? ' is-active' : ''}" role="option" aria-selected="${o.value === cur}">
<span class="ctl-select-opt-label">${esc(o.label)}</span>
<span class="ctl-select-check" aria-hidden="true">${o.value === cur ? icon('check') : ''}</span>
</button>`,
onPick: o => {
cur = o.value;
paint();
trigger.focus();
try { onChange(o.value); } catch (e) { console.error('[Select] onChange', e); }
},
canOpen: () => alive && !trigger.disabled,
onOpen: () => { trigger.setAttribute('aria-expanded', 'true'); wrap.classList.add('is-open'); },
onClose: () => { trigger.setAttribute('aria-expanded', 'false'); wrap.classList.remove('is-open'); },
});

function open() {
if (!alive || trigger.disabled || !opts.length) return;
const idx = opts.findIndex(o => o.value === cur);
dd.setItems(opts, { active: idx >= 0 ? idx : 0 });
}

const onClick = () => { if (dd.isOpen()) dd.close(); else open(); };
const onKey = e => { if (dd.handleKey(e, open)) e.preventDefault(); };
trigger.addEventListener('click', onClick);
trigger.addEventListener('keydown', onKey);
paint();

const api = {
el: wrap,
get value() { return cur; },
set value(v) { api.set(v); },
/** Внешняя синхронизация: значение без onChange. */
set(v) { cur = v; paint(); if (dd.isOpen()) open(); },
/** Новый состав пунктов (динамические списки имён). */
setOptions(next, nextValue) {
opts = Array.isArray(next) ? next.slice() : [];
const want = nextValue !== undefined ? nextValue : cur;
cur = opts.some(o => o.value === want) ? want : (opts[0] ? opts[0].value : null);
paint();
if (dd.isOpen()) open();
},
get disabled() { return trigger.disabled; },
set disabled(v) {
trigger.disabled = !!v;
if (trigger.disabled) dd.close();
},
focus() { try { trigger.focus(); } catch (_) { /* noop */ } },
open,
close() { dd.close(); },
destroy() {
alive = false;
trigger.removeEventListener('click', onClick);
trigger.removeEventListener('keydown', onKey);
dd.destroy();
},
};
return api;
}
// TODO: Future Enhancement — поиск по пунктам при длинных списках
// (тот же dropdown, renderItem уже готов к подсветке подстроки).
export default { createSelect };