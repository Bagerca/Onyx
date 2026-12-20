// js/components/controls.js
/* ============================================================
ONYX · Фабрики строк настроек. Контракт контрола:
{ nodes: HTMLElement[], set?(value), destroy?() }.
Строки добавляются в карточку ПРЯМЫМИ соседями — сохраняется
CSS-правило .set-row + .set-row (разделители между строками).
Все цвета/размеры — из существующих токенов.
УНИФИКАЦИЯ: заполнение range → helpers.paintRange (единый источник).
ИЗМЕНЕНО (рефакторинг настроек):
· sectionCard(title, icon?) — опциональная иконка рисует шапку
.card-head с бейджем .card-ic; вызовы с одним аргументом
(equalizerView и др.) работают 1:1;
· selectRow больше НЕ нативный <select>: стилизованное меню
поверх components/dropdown.js (реестр «одно открытое»,
клавиатура, клик-вне, позиционирование вверх/вниз внутри
скролл-контейнера). Контракт {nodes,set} прежний + destroy().
============================================================ */
import { icon } from '../utils/icons.js';
import { esc, paintRange } from '../utils/helpers.js';
import { createDropdown } from './dropdown.js';
/* Карточка-секция. add() принимает DOM-узлы и контролы ({nodes}). */
export function sectionCard(title, iconName = null) {
const el = document.createElement('section');
el.className = 'card';
el.innerHTML = iconName
? `<div class="card-head"><span class="card-ic" aria-hidden="true">${icon(iconName)}</span><div class="card-title">${esc(title)}</div></div>`
: `<div class="card-title">${esc(title)}</div>`;
return {
el,
add(...items) {
for (const it of items) {
if (!it) continue;
if (it instanceof Node) el.appendChild(it);
else if (Array.isArray(it.nodes)) it.nodes.forEach(n => el.appendChild(n));
}
return this;
}
};
}
function rowMain(name, desc) {
const main = document.createElement('div');
main.className = 'set-row-main';
main.innerHTML = `<div class="set-row-name">${esc(name)}</div>${desc ? `<div class="set-row-desc">${esc(desc)}</div>` : ''}`;
return main;
}
/* Тумблер (role=switch). set() не эмитит onChange — только визуал. */
export function toggleRow({ name, desc = '', value = false, onChange = () => {} }) {
const el = document.createElement('div');
el.className = 'set-row';
el.appendChild(rowMain(name, desc));
const btn = document.createElement('button');
btn.type = 'button';
btn.className = 'toggle';
btn.setAttribute('role', 'switch');
btn.setAttribute('aria-checked', String(!!value));
btn.setAttribute('aria-label', name);
el.appendChild(btn);
btn.addEventListener('click', () => {
const next = btn.getAttribute('aria-checked') !== 'true';
btn.setAttribute('aria-checked', String(next));
try { onChange(next); } catch (e) { console.error('[Controls] toggle onChange', e); }
});
return { nodes: [el], set(v) { btn.setAttribute('aria-checked', String(!!v)); } };
}
/* Сегмент-переключатель: строка-заголовок + блок .segmented. */
export function segmentedRow({ name, desc = '', options = [], value, onChange = () => {} }) {
const row = document.createElement('div');
row.className = 'set-row';
row.appendChild(rowMain(name, desc));
const seg = document.createElement('div');
seg.className = 'segmented';
seg.setAttribute('role', 'group');
seg.setAttribute('aria-label', name);
seg.innerHTML = options.map(o => `
<button type="button" data-v="${esc(o.value)}" class="${o.value === value ? 'is-active' : ''}" aria-pressed="${o.value === value}" title="${esc(o.label)}">
${o.icon ? icon(o.icon) : ''}<span class="seg-label">${esc(o.label)}</span>
</button>`).join('');
function set(v) {
seg.querySelectorAll('[data-v]').forEach(x => {
const on = x.dataset.v === v;
x.classList.toggle('is-active', on);
x.setAttribute('aria-pressed', String(on));
});
}
seg.addEventListener('click', e => {
const b = e.target.closest('[data-v]');
if (!b) return;
set(b.dataset.v);
try { onChange(b.dataset.v); } catch (err) { console.error('[Controls] segmented onChange', err); }
});
return { nodes: [row, seg], set };
}
/* Select-строка: стилизованное меню поверх dropdown.js (не нативный select). */
export function selectRow({ name, desc = '', options = [], value, onChange = () => {}, boundary = '.view-scroll' }) {
const el = document.createElement('div');
el.className = 'set-row';
el.appendChild(rowMain(name, desc));
const wrap = document.createElement('div');
wrap.className = 'ctl-select set-control';
const trigger = document.createElement('button');
trigger.type = 'button';
trigger.className = 'ctl-select-trigger';
trigger.setAttribute('aria-haspopup', 'listbox');
trigger.setAttribute('aria-expanded', 'false');
trigger.setAttribute('aria-label', name);
trigger.innerHTML = `<span class="ctl-select-value"></span><span class="ctl-select-caret" aria-hidden="true">${icon('chevronRight')}</span>`;
const menu = document.createElement('div');
menu.className = 'ctl-select-menu hidden';
menu.setAttribute('role', 'listbox');
menu.setAttribute('aria-label', name);
const list = document.createElement('div');
list.className = 'ctl-select-list';
menu.appendChild(list);
wrap.appendChild(trigger);
wrap.appendChild(menu);
el.appendChild(wrap);
const valueEl = trigger.querySelector('.ctl-select-value');
const opts = Array.isArray(options) ? options : [];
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
minH: 132,
maxH: 264,
renderItem: (o, active) => `
<button type="button" class="ctl-select-opt${o.value === cur ? ' is-selected' : ''}${active ? ' is-active' : ''}" role="option" aria-selected="${o.value === cur}">
<span class="ctl-select-opt-label">${esc(o.label)}</span>
<span class="ctl-select-check" aria-hidden="true">${o.value === cur ? icon('check') : ''}</span>
</button>`,
onPick: o => {
cur = o.value;
paint();
trigger.focus();
try { onChange(o.value); } catch (e) { console.error('[Controls] select onChange', e); }
},
canOpen: () => alive,
onOpen: () => { trigger.setAttribute('aria-expanded', 'true'); wrap.classList.add('is-open'); },
onClose: () => { trigger.setAttribute('aria-expanded', 'false'); wrap.classList.remove('is-open'); },
});
function open() {
if (!alive || !opts.length) return;
const idx = opts.findIndex(o => o.value === cur);
dd.setItems(opts, { active: idx >= 0 ? idx : 0 });
}
trigger.addEventListener('click', () => {
if (dd.isOpen()) dd.close(); else open();
});
trigger.addEventListener('keydown', e => {
if (dd.handleKey(e, open)) e.preventDefault();
});
paint();
return {
nodes: [el],
set(v) { cur = v; paint(); if (dd.isOpen()) open(); },
destroy() { alive = false; dd.destroy(); },
};
}
/* Слайдер 0..1 с живым процентом. Внешний set() игнорируется,
пока пользователь тянет ползунок — нет «дёрганья» от эха Store. */
export function rangeRow({ name, desc = '', value = 0, onChange = () => {}, format = v => Math.round(v * 100) + '%' }) {
const el = document.createElement('div');
el.className = 'set-row';
el.appendChild(rowMain(name, desc));
const input = document.createElement('input');
input.className = 'range set-control';
input.type = 'range'; input.min = '0'; input.max = '100'; input.step = '1';
input.setAttribute('aria-label', name);
const label = document.createElement('b');
label.className = 'mono';
el.appendChild(input);
el.appendChild(label);
let dragging = false;
function paint(v) {
const pct = Math.min(100, Math.max(0, v * 100));
input.value = String(pct);
paintRange(input, pct);
label.textContent = format(v);
}
paint(value);
input.addEventListener('pointerdown', () => { dragging = true; });
input.addEventListener('pointerup', () => { dragging = false; });
input.addEventListener('pointercancel', () => { dragging = false; });
input.addEventListener('input', () => {
const v = Number(input.value) / 100;
paintRange(input, Number(input.value));
label.textContent = format(v);
try { onChange(v); } catch (e) { console.error('[Controls] range onChange', e); }
});
input.addEventListener('change', () => { dragging = false; });
return { nodes: [el], set(v) { if (!dragging) paint(v); } };
}
/* Строка «название — значение». valueEl доступен для доп. классов. */
export function infoRow({ name, desc = '', value = '…', valueClass = '' }) {
const el = document.createElement('div');
el.className = 'set-row';
el.appendChild(rowMain(name, desc));
const b = document.createElement('b');
b.className = 'mono' + (valueClass ? ' ' + valueClass : '');
b.textContent = value;
el.appendChild(b);
const descEl = el.querySelector('.set-row-desc');
return {
nodes: [el],
valueEl: b,
set(v) { b.textContent = v; },
setDesc(text) { if (descEl) descEl.textContent = text; }
};
}
/* Кликабельная строка-ссылка (вся строка — тач-цель). */
export function linkRow({ name, desc = '', value = '', valueClass = '', onClick = () => {} }) {
const el = document.createElement('div');
el.className = 'set-row';
el.setAttribute('role', 'button');
el.tabIndex = 0;
el.appendChild(rowMain(name, desc));
const b = document.createElement('b');
b.className = 'mono' + (valueClass ? ' ' + valueClass : '');
b.textContent = value;
el.appendChild(b);
const chev = document.createElement('span');
chev.className = 'icon-btn';
chev.setAttribute('aria-hidden', 'true');
chev.innerHTML = icon('chevronRight');
el.appendChild(chev);
const fire = () => { try { onClick(); } catch (e) { console.error('[Controls] link onClick', e); } };
el.addEventListener('click', fire);
el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fire(); } });
return { nodes: [el], valueEl: b, set(v) { b.textContent = v; } };
}
/* Ряд кнопок-действий. onClick может быть async — ошибки логируются. */
export function actionsRow(buttons = []) {
const el = document.createElement('div');
el.className = 'set-actions';
for (const b of buttons) {
const btn = document.createElement('button');
btn.type = 'button';
btn.className = 'btn btn-s' + (b.kind === 'primary' ? ' btn-primary' : b.kind === 'danger' ? ' btn-danger' : b.kind === 'ghost' ? ' btn-ghost' : '');
btn.innerHTML = `${b.icon ? icon(b.icon) : ''}<span>${esc(b.label)}</span>`;
btn.addEventListener('click', async () => {
try { await b.onClick(); } catch (e) { console.error('[Controls] action «' + b.label + '»', e); }
});
el.appendChild(btn);
}
return { nodes: [el] };
}
/* Пояснительный текст под настройкой. */
export function hintText(text) {
const p = document.createElement('p');
p.className = 'form-hint muted';
p.textContent = text;
return { nodes: [p] };
}
/* Чипы технологий (экран «О приложении»). */
export function chipsRow(labels = []) {
const el = document.createElement('div');
el.className = 'chips set-chips';
el.innerHTML = labels.map(l => `<span class="chip">${esc(l)}</span>`).join('');
return { nodes: [el] };
}
export default { sectionCard, toggleRow, segmentedRow, selectRow, rangeRow, infoRow, linkRow, actionsRow, hintText, chipsRow };