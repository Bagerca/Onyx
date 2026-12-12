/* ============================================================
ONYX · Чип-инпут с автодополнением из существующих тегов.
· Enter / запятая / клик по подсказке — добавить тег.
· Paste "A, B" разбивается на несколько тегов.
· Backspace по пустому полю снимает последний чип.
· ↑/↓ по подсказкам, Esc — закрыть, blur — сохранить набранное.
============================================================ */
import { icon } from '../utils/icons.js';
import { $, esc, debounce } from '../utils/helpers.js';
import { t } from '../utils/strings.js';

export function createTagInput({ placeholder = '', values = [], suggest = () => [], onChange = () => {}, kind = '' }) {
const wrap = document.createElement('div');
wrap.className = 'taginput' + (kind ? ' taginput-' + kind : '');
wrap.innerHTML = `
<div class="taginput-chips" data-chips></div>
<input class="taginput-field" data-in type="text" autocomplete="off" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}">
<div class="taginput-dd hidden" data-dd role="listbox"></div>`;
const input = $('[data-in]', wrap), chips = $('[data-chips]', wrap), dd = $('[data-dd]', wrap);
let vals = values.slice(), items = [], active = -1;

const same = (a, b) => a.toLowerCase() === b.toLowerCase();
function emit() { try { onChange(vals.slice()); } catch (e) { console.error('[TagInput] onChange', e); } }

function renderChips() {
chips.innerHTML = vals.map((v, i) => `
<span class="tagchip${kind ? ' ' + kind : ''}">
<span>${esc(v)}</span>
<button type="button" data-rm="${i}" aria-label="${esc(t('common.delete'))}">${icon('close')}</button>
</span>`).join('');
}

function hideDD() { dd.classList.add('hidden'); active = -1; }

function renderDD() {
if (!items.length) { hideDD(); return; }
dd.innerHTML = items.map((it, i) => `
<button type="button" class="taginput-item${i === active ? ' is-active' : ''}${it.isNew ? ' is-new' : ''}" data-name="${esc(it.name)}" role="option">
<span class="taginput-item-main">
<span class="taginput-name">${it.isNew ? icon('plus') : ''}${esc(it.name)}</span>
${it.meta ? `<span class="taginput-meta">${esc(it.meta)}</span>` : ''}
</span>
${it.sub ? `<span class="taginput-sub">${esc(it.sub)}</span>` : ''}
</button>`).join('');
dd.classList.remove('hidden');
}

function refreshDD() {
const q = input.value;
let list = [];
try { list = suggest(q, vals) || []; } catch (e) { console.warn('[TagInput] suggest', e); }
const needle = q.trim();
if (needle && !list.some(x => same(x.name, needle)) && !vals.some(v => same(v, needle))) {
list = [{ name: needle, meta: t('editor.new'), isNew: true }, ...list];
}
items = list.slice(0, 7); active = -1; renderDD();
}
const updateDD = debounce(refreshDD, 100);

function add(name) {
const clean = String(name || '').replace(/\s+/g, ' ').trim();
if (!clean || vals.some(v => same(v, clean))) { input.value = ''; hideDD(); return false; }
vals.push(clean); renderChips(); emit();
input.value = ''; hideDD();
return true;
}
function commitPending() { if (input.value.trim()) add(input.value); }

chips.addEventListener('click', e => {
const b = e.target.closest('[data-rm]');
if (!b) return;
e.stopPropagation();
vals.splice(Number(b.dataset.rm), 1);
renderChips(); emit(); input.focus();
});

input.addEventListener('input', updateDD);
input.addEventListener('focus', refreshDD);
input.addEventListener('keydown', e => {
if (e.key === 'Escape') { hideDD(); return; }
if (e.key === ',' ) { e.preventDefault(); commitPending(); return; }
if (e.key === 'Backspace' && !input.value && vals.length) { vals.pop(); renderChips(); emit(); return; }
if (dd.classList.contains('hidden')) { if (e.key === 'Enter') { e.preventDefault(); commitPending(); } return; }
if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(items.length - 1, active + 1); renderDD(); }
else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(-1, active - 1); renderDD(); }
else if (e.key === 'Enter') { e.preventDefault(); if (active >= 0 && items[active]) add(items[active].name); else commitPending(); }
});
input.addEventListener('paste', e => {
const text = (e.clipboardData || window.clipboardData).getData('text');
if (/[,;\n]/.test(text)) {
e.preventDefault();
text.split(/[,;\n]+/).forEach(p => add(p));
}
});
input.addEventListener('blur', () => { setTimeout(() => { if (!wrap.contains(document.activeElement)) { commitPending(); hideDD(); } }, 140); });

dd.addEventListener('pointerdown', e => e.preventDefault());
dd.addEventListener('click', e => {
const b = e.target.closest('[data-name]');
if (b) { add(b.dataset.name); input.focus(); }
});

wrap.addEventListener('click', e => { if (!e.target.closest('[data-rm]') && !e.target.closest('.taginput-dd')) input.focus(); });

const onDoc = e => { if (!wrap.contains(e.target)) hideDD(); };
document.addEventListener('pointerdown', onDoc);

renderChips();
return {
el: wrap,
getValues: () => vals.slice(),
setValues(v) { vals = (v || []).slice(); renderChips(); },
add,
focus() { input.focus(); },
destroy() { document.removeEventListener('pointerdown', onDoc); }
};
}

export default { createTagInput };