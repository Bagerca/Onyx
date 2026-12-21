// js/components/dropdown.js
/* ============================================================
ONYX · Ядро выпадающего меню — единственный источник логики.
Раньше она была написана четыре раза: searchBar, editor/dom.chipInput,
tagInput (мёртв), creditInput (мёртв). Теперь здесь:
· РЕЕСТР: открытым может быть РОВНО одно меню во всём приложении —
  чужой список не всплывает поверх поля, в которое ушёл фокус;
· ВЫБОР на pointerdown + preventDefault: фокус не уходит, blur
  вообще не участвует в выборе (главная причина «моргания»);
· КЛАВИАТУРА ↑/↓/Enter/Esc统一 через handleKey() — потребитель
  только решает, когда preventDefault;
· ПОЗИЦИОНИРОВАНИЕ вверх/вниз по свободному месту внутри boundary
  (скролл-контейнер экрана), с запасом под футер меню;
· клик вне — закрыть; скролл/resize — перепозиционировать;
· onRender зовётся ТОЛЬКО при смене состава, не на каждый ↑/↓ —
  асинхронная докраска строк (обложки) не запускается по кругу.
НОВОЕ: closeAllDropdowns() — аддитивный экспорт для системной
кнопки Back (backButtonService): закрыть все открытые меню,
true = хотя бы одно было открыто.
ИЗМЕНЕНО (партия W2): АДДИТИВНАЯ опция portal.
ЗАЧЕМ: меню позиционируется absolute внутри якоря, а любой
скролл-контейнер режет его по обеим осям (overflow-y:auto +
overflow-x:hidden = клип). В настройках это не видно: boundary
'.view-scroll' совпадает с клипом и place() уводит меню вверх.
Внутри <dialog> якорь лежит в .modal-body (тоже клип), и меню
обрезается краем тела модалки — выбрать имя в mergeDialog было
нельзя. portal:true выносит узел меню в ближайший <dialog>
(остаётся в top-layer, поэтому НЕ прячется за модалкой) или в
<body>, и позиционирует его fixed по rect якоря. Клип любого
прокручиваемого предка перестаёт действовать.
Инварианты портала:
· перенос ОДИН раз при первом открытии, узел живёт в хосте;
· слушатели menu/pointerdown переезжают вместе с узлом;
· «клик вне» уже проверяет menu.contains отдельно от root;
· scroll (capture) и resize пересчитывают fixed-координаты;
· destroy() снимает перенесённый узел — утечки в <body> нет.
Опция НЕ обязательна: searchBar / chipInput / selectRow в
настройках работают в прежнем inline-режиме 1:1.
Разметку и классы рисует потребитель: CSS приложения не меняется.
============================================================ */
const instances = new Set();
const MENU_MIN = 132;
const MENU_MAX = 244;
const GAP = 6;
function closeOthers(me) {
for (const d of instances) {
if (d !== me) { try { d.close(); } catch (e) { console.warn('[Dropdown] close other', e && e.message); } }
}
}
/** Закрыть все открытые меню (системный Back). true — было открытое. */
export function closeAllDropdowns() {
let any = false;
for (const d of instances) {
try {
if (d.isOpen()) { any = true; d.close(); }
} catch (e) { console.warn('[Dropdown] closeAll', e && e.message); }
}
return any;
}
/**
* @param {Object} o
* @param {HTMLElement} o.anchor      якорь позиционирования (бокс поля)
* @param {HTMLElement} o.menu        контейнер меню (переключается .hidden)
* @param {HTMLElement} [o.list]      скроллящийся список пунктов (по умолчанию = menu)
* @param {HTMLElement} [o.root]      корень компонента для теста «клик вне»
* @param {(item:any,active:boolean,index:number)=>string} o.renderItem
* @param {(item:any)=>void} o.onPick
* @param {string|HTMLElement|null} [o.boundary]  скролл-контейнер (селектор от anchor)
* @param {boolean} [o.portal]        вынести меню из клипа предков (fixed)
* @param {string} [o.emptyHtml]      что показать при нуле пунктов (иначе меню закрывается)
* @param {number} [o.reserve]        запас высоты под футер меню
* @param {()=>boolean} [o.canOpen]   можно ли открывать (например, поле в фокусе)
* @param {(items:Array,listEl:HTMLElement)=>void} [o.onRender]
*/
export function createDropdown({
anchor,
menu,
list = menu,
root = null,
renderItem,
onPick,
boundary = null,
portal = false,
minH = MENU_MIN,
maxH = MENU_MAX,
reserve = 0,
emptyHtml = '',
canOpen = () => true,
onRender = () => {},
onOpen = () => {},
onClose = () => {},
onOutside = null,
}) {
let items = [];
let active = -1;
let open = false;
let alive = true;
let portaled = false;
const scope = () => root || anchor;
function boundaryEl() {
if (!boundary) return null;
if (typeof boundary === 'string') { try { return anchor.closest(boundary); } catch (_) { return null; } }
return boundary;
}
/* Хост портала: ближайший dialog (top-layer) либо body. */
function portalHost() {
try { return (anchor.closest && anchor.closest('dialog')) || document.body; }
catch (_) { return document.body; }
}
function mountPortal() {
if (!portal || portaled) return;
const host = portalHost();
if (!host) return;
host.appendChild(menu);
menu.style.position = 'fixed';
menu.style.right = 'auto';
portaled = true;
}
/* Вверх, если снизу не помещается минимальная высота. */
function place() {
const sc = boundaryEl();
const r = anchor.getBoundingClientRect();
if (portal) {
/* fixed по вьюпорту, но в границах boundary, если он задан. */
const b = sc ? sc.getBoundingClientRect() : null;
const top = b ? Math.max(b.top, 0) : 0;
const bottom = b ? Math.min(b.bottom, window.innerHeight) : window.innerHeight;
const below = bottom - r.bottom - GAP * 2;
const above = r.top - top - GAP * 2;
const up = below < minH && above > below;
const avail = Math.max(0, up ? above : below);
const room = Math.max(Math.min(minH, 96), Math.min(maxH, avail));
menu.style.left = Math.round(r.left) + 'px';
menu.style.width = Math.round(r.width) + 'px';
menu.style.top = up ? 'auto' : Math.round(r.bottom + GAP) + 'px';
menu.style.bottom = up ? Math.round(window.innerHeight - r.top + GAP) + 'px' : 'auto';
list.style.maxHeight = room + 'px';
return;
}
const top = sc ? sc.getBoundingClientRect().top : 0;
const bottom = sc ? sc.getBoundingClientRect().bottom : window.innerHeight;
const below = bottom - r.bottom - GAP * 2;
const above = r.top - top - GAP * 2;
const up = below < minH && above > below;
menu.style.top = up ? 'auto' : `calc(100% + ${GAP}px)`;
menu.style.bottom = up ? `calc(100% + ${GAP}px)` : 'auto';
const room = Math.max(minH, Math.min(maxH, (up ? above : below) - reserve));
list.style.maxHeight = room + 'px';
}
function paintActive() {
const kids = list.children;
for (let i = 0; i < kids.length; i++) {
const on = i === active;
kids[i].classList.toggle('is-active', on);
kids[i].setAttribute('aria-selected', String(on));
}
const cur = kids[active];
if (cur) { try { cur.scrollIntoView({ block: 'nearest' }); } catch (_) { /* noop */ } }
}
function close() {
const was = open;
open = false;
active = -1;
menu.classList.add('hidden');
if (was) { try { onClose(); } catch (e) { console.warn('[Dropdown] onClose', e && e.message); } }
}
function render() {
if (!alive) return;
if (!canOpen()) { close(); return; }
if (!items.length && !emptyHtml) { close(); return; }
closeOthers(api);
list.innerHTML = items.length
? items.map((it, i) => renderItem(it, i === active, i)).join('')
: emptyHtml;
/* Индекс проставляет ядро — потребитель не обязан помнить data-атрибут. */
if (items.length) {
const kids = list.children;
for (let i = 0; i < kids.length; i++) kids[i].dataset.ddI = String(i);
}
mountPortal();
place();
menu.classList.remove('hidden');
const was = open;
open = true;
if (items.length) { try { onRender(items, list); } catch (e) { console.warn('[Dropdown] onRender', e && e.message); } }
if (!was) { try { onOpen(); } catch (e) { console.warn('[Dropdown] onOpen', e && e.message); } }
}
function setItems(next, { active: a = -1, openNow = true } = {}) {
items = Array.isArray(next) ? next : [];
active = a;
if (!openNow) { close(); return; }
render();
}
function move(delta) {
if (!open || !items.length) return;
active = active < 0
? (delta > 0 ? 0 : items.length - 1)
: (active + delta + items.length) % items.length;
paintActive();
}
function pick(item) {
close();
try { onPick(item); } catch (e) { console.error('[Dropdown] onPick', e); }
}
function pickActive() {
if (active >= 0 && items[active]) { pick(items[active]); return true; }
return false;
}
/** true — событие обработано, потребитель делает preventDefault(). */
function handleKey(e, requestOpen = null) {
if (e.key === 'Escape') { if (open) { close(); return true; } return false; }
if (e.key === 'ArrowDown') {
if (!open) { if (requestOpen) requestOpen(); } else move(1);
return true;
}
if (e.key === 'ArrowUp') { if (open) { move(-1); return true; } return false; }
if (e.key === 'Enter') return pickActive();
return false;
}
/* Выбор ДО blur: фокус остаётся в поле. */
const onMenuPointer = e => {
const el = e.target.closest('[data-dd-i]');
if (!el || !list.contains(el)) return;
e.preventDefault();
e.stopPropagation();
const i = Number(el.dataset.ddI);
if (items[i]) pick(items[i]);
};
const swallowMouse = e => e.preventDefault();
menu.addEventListener('pointerdown', onMenuPointer);
menu.addEventListener('mousedown', swallowMouse);
const onDocPointer = e => {
if (!open) return;
if (scope().contains(e.target) || menu.contains(e.target)) return;
close();
if (onOutside) { try { onOutside(e); } catch (err) { console.warn('[Dropdown] onOutside', err && err.message); } }
};
document.addEventListener('pointerdown', onDocPointer, true);
/* capture: scroll не всплывает, но проходит фазу перехвата. */
const onScroll = () => { if (open) place(); };
document.addEventListener('scroll', onScroll, true);
window.addEventListener('resize', onScroll);
const api = {
setItems,
refresh: render,
move,
close,
pick,
pickActive,
handleKey,
isOpen: () => open,
activeIndex: () => active,
items: () => items.slice(),
setActive(i) { active = i; if (open) paintActive(); },
destroy() {
alive = false;
instances.delete(api);
document.removeEventListener('pointerdown', onDocPointer, true);
document.removeEventListener('scroll', onScroll, true);
window.removeEventListener('resize', onScroll);
menu.removeEventListener('pointerdown', onMenuPointer);
menu.removeEventListener('mousedown', swallowMouse);
close();
/* Портальный узел живёт вне компонента — снимаем его сами. */
if (portaled) {
try { menu.remove(); } catch (_) { /* noop */ }
portaled = false;
}
},
};
instances.add(api);
return api;
}
// TODO: Future Enhancement — виртуализация меню при >200 подсказок.
export default { createDropdown, closeAllDropdowns };