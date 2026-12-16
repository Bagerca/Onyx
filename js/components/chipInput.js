// js/components/chipInput.js
/* ============================================================
ONYX · Единый чип-инпут (авторы / фиты / альбомы и любые теги).
Заменяет editor/dom.chipInput; мёртвые tagInput.js и creditInput.js
удалены. Меню целиком ведёт components/dropdown.js — здесь только
чипы и правила ввода:
· ФОКУС / КЛИК по полю — меню открывается СРАЗУ, даже без текста:
  потребитель отдаёт топ по весу (кол-ву треков), ввод фильтрует;
· Enter / запятая — применить набранное;
· Backspace по пустому полю — снять последний чип;
· Paste «A, B; C» — разбить на несколько тегов;
· blur коммитит набранное МОЛЧА и никогда не открывает меню;
· клик по чипу-крестику — удалить, фокус возвращается в поле.
НОВОЕ: аватарки в подсказках. Опция avatar(item) → Promise<url|null>
резолвит картинку (артист — файл-аватар из папки, альбом — обложка
трека); пока грузится / если нет — плейсхолдер avatarIcon.
Результаты кэшируются на инстанс, устаревшие paint-токены гасятся.
Разметка и классы .edc-* прежние + .edc-opt-cover.
============================================================ */
import { icon } from '../utils/icons.js';
import { esc } from '../utils/helpers.js';
import { createDropdown } from './dropdown.js';
export function chipInput({
placeholder = '',
label = '',
values = [],
suggest = () => [],
onChange = () => {},
boundary = '.ed-scroll',
avatar = null,
avatarIcon = 'user',
}) {
const el = document.createElement('div');
el.className = 'edc';
el.innerHTML = `<div class="edc-box" data-box></div><div class="edc-menu hidden" data-menu role="listbox" aria-label="${esc(label || placeholder)}"></div>`;
const box = el.querySelector('[data-box]');
const menu = el.querySelector('[data-menu]');
const input = document.createElement('input');
input.className = 'edc-input';
input.type = 'text';
input.placeholder = placeholder;
input.autocomplete = 'off';
input.spellcheck = false;
input.setAttribute('enterkeyhint', 'done');
input.setAttribute('aria-label', label || placeholder);
box.appendChild(input);
let vals = [...values];
let alive = true;
let paintToken = 0;
const coverCache = new Map();   // name → url | null (нет аватара)
const dd = createDropdown({
root: el,
anchor: box,
menu,
boundary,
maxH: 288,
renderItem: (m, active) => `
<button type="button" class="edc-opt${active ? ' is-active' : ''}" role="option" aria-selected="${active}">
<span class="edc-opt-cover" aria-hidden="true">${icon(avatarIcon)}</span>
<span class="edc-opt-name">${esc(m.name)}</span>
${m.isNew ? '<span class="edc-opt-new">новый</span>' : `<span class="edc-opt-count">${m.count}</span>`}
</button>`,
onPick: m => { commit(m.name); input.focus(); },
/* Меню не открывается, если поле уже потеряло фокус. */
canOpen: () => alive && document.activeElement === input,
/* Асинхронная докраска аватарок после каждой пересборки списка. */
onRender: (items, list) => {
if (!avatar || !alive) return;
const mine = ++paintToken;
items.forEach((it, i) => {
const slot = list.querySelector(`[data-dd-i="${i}"] .edc-opt-cover`);
if (!slot) return;
const cached = coverCache.get(it.name);
if (cached) { slot.innerHTML = `<img src="${cached}" alt="">`; return; }
if (cached === null) return;
Promise.resolve()
.then(() => avatar(it))
.then(url => {
coverCache.set(it.name, url || null);
if (!alive || mine !== paintToken || !url) return;
const el2 = list.querySelector(`[data-dd-i="${i}"] .edc-opt-cover`);
if (el2) el2.innerHTML = `<img src="${url}" alt="">`;
})
.catch(e => {
coverCache.set(it.name, null);
console.warn('[ChipInput] avatar', it.name, e && e.message);
});
});
},
});
function emit() { try { onChange([...vals]); } catch (e) { console.error('[ChipInput] onChange', e); } }
function renderChips() {
box.querySelectorAll('.edc-chip').forEach(n => n.remove());
vals.forEach((v, i) => {
const c = document.createElement('span');
c.className = 'edc-chip';
c.innerHTML = `<span>${esc(v)}</span><button type="button" data-rm="${i}" aria-label="Убрать ${esc(v)}">${icon('close')}</button>`;
box.insertBefore(c, input);
});
input.placeholder = vals.length ? '' : placeholder;
}
function refresh() {
if (!alive) return;
let list = [];
try { list = suggest(input.value.trim(), vals) || []; }
catch (e) { console.error('[ChipInput] suggest', e); list = []; }
dd.setItems(list, { active: -1 });
}
function commit(name) {
const n = String(name || '').replace(/\s+/g, ' ').trim();
input.value = '';
dd.close();
if (!n) return false;
if (vals.some(v => v.toLowerCase() === n.toLowerCase())) return false;
vals.push(n);
renderChips();
emit();
return true;
}
function removeAt(i) {
if (i < 0 || i >= vals.length) return;
vals.splice(i, 1);
dd.close();
renderChips();
emit();
}
box.addEventListener('click', e => {
const rm = e.target.closest('[data-rm]');
if (rm) { removeAt(Number(rm.dataset.rm)); input.focus(); return; }
input.focus();
refresh();           // клик по полю открывает топ даже без текста
});
input.addEventListener('input', refresh);
input.addEventListener('focus', refresh);   // сразу при входе в поле
input.addEventListener('click', refresh);   // повторный клик — снова открыть
input.addEventListener('keydown', e => {
if (e.key === ',') { e.preventDefault(); commit(input.value); return; }
if (e.key === 'Backspace' && !input.value && vals.length) { e.preventDefault(); removeAt(vals.length - 1); return; }
if (dd.handleKey(e, refresh)) e.preventDefault();
});
input.addEventListener('paste', e => {
const text = ((e.clipboardData || window.clipboardData) && (e.clipboardData || window.clipboardData).getData('text')) || '';
if (!/[,;\n]/.test(text)) return;
e.preventDefault();
text.split(/[,;\n]+/).forEach(p => commit(p));
});
/* Тихий коммит: меню НЕ открывает. */
input.addEventListener('blur', () => {
setTimeout(() => {
if (!alive) return;
if (!el.contains(document.activeElement)) {
if (input.value.trim()) commit(input.value);
dd.close();
}
}, 120);
});
renderChips();
return {
el,
get values() { return [...vals]; },
set(v) { vals = [...(v || [])]; renderChips(); },
add(name) { return commit(name); },
focus() { input.focus(); },
refresh,
destroy() { alive = false; paintToken++; dd.destroy(); },
};
}
// TODO: Future Enhancement — drag-to-reorder чипов (порядок = вклад авторов).
export default { chipInput };