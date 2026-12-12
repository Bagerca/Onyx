/* ============================================================
ONYX · Универсальный поисковый бар с выпадающими подсказками.
Один компонент для библиотеки и коллекций — без дублирования.
· Лупа — кнопка «Искать» (аналог Enter на ПК).
· Нативный крестик input[type=search] скрыт классом search-input,
  остаётся ровно один наш крестик очистки.
· Клавиатура: ↑/↓ по подсказкам, Enter — выбрать/применить,
  Esc — закрыть выпадающий список.
· Клик вне бара закрывает подсказки.
============================================================ */
import { icon } from '../utils/icons.js';
import { $, esc, debounce } from '../utils/helpers.js';
import { t } from '../utils/strings.js';

/**
 * @param {Object} opts
 * @param {string} opts.placeholder
 * @param {string} [opts.value]
 * @param {(q:string)=>{list:Array,total:number}} opts.suggest  источник подсказок (top-N + total)
 * @param {(item:any,active:boolean)=>string} opts.renderRow    HTML строки подсказки (обязателен data-sid=item.id)
 * @param {(item:any,listEl:HTMLElement)=>void} [opts.paintRow] асинхронная докраска строки (обложка)
 * @param {(q:string)=>void} opts.onSearch                      применить фильтр (Enter / лупа / «показать все»)
 * @param {(item:any)=>void} opts.onPick                        выбор подсказки
 * @param {string} [opts.emptyText]
 * @param {(total:number)=>string} [opts.allLabel]
 */
export function createSearchBar({
placeholder = '',
value = '',
suggest,
renderRow,
paintRow = null,
onSearch,
onPick,
emptyText = null,
allLabel = null
}) {
const wrap = document.createElement('div');
wrap.className = 'searchbar searchbar--action';
wrap.innerHTML = `
<button type="button" class="search-btn" data-submit aria-label="${esc(t('search.submit'))}" title="${esc(t('search.submit'))}">${icon('search')}</button>
<input class="input search-input" data-search type="search" autocomplete="off" placeholder="${esc(placeholder)}" value="${esc(value)}" aria-label="${esc(placeholder)}">
<button type="button" class="search-clear hidden" data-clear aria-label="${esc(t('search.clear'))}">${icon('close')}</button>
<div class="search-dd hidden" data-dd>
<div class="search-dd-list" data-dd-list></div>
<button type="button" class="search-dd-all" data-dd-all></button>
</div>`;
const input = $('[data-search]', wrap);
const dd = $('[data-dd]', wrap);
const ddList = $('[data-dd-list]', wrap);
const ddAll = $('[data-dd-all]', wrap);
const clearBtn = $('[data-clear]', wrap);
let matches = [], total = 0, active = -1;

function hideDD() { dd.classList.add('hidden'); active = -1; }

function renderDD() {
ddList.innerHTML = matches.length
? matches.map((it, i) => renderRow(it, i === active)).join('')
: `<div class="search-none">${esc(emptyText || t('search.none'))}</div>`;
ddAll.textContent = allLabel ? allLabel(total) : t('search.all', { n: total });
ddAll.classList.toggle('hidden', total === 0);
dd.classList.remove('hidden');
if (paintRow) matches.forEach(it => { try { paintRow(it, ddList); } catch (e) { console.warn('[SearchBar] paintRow', e); } });
}

const updateDD = debounce(() => {
const q = input.value;
clearBtn.classList.toggle('hidden', !q);
if (!q.trim()) { hideDD(); return; }
try {
const res = suggest(q);
matches = res.list || []; total = res.total || 0; active = -1;
renderDD();
} catch (e) { console.error('[SearchBar] suggest', e); hideDD(); }
}, 120);

/* Применить фильтр — Enter, лупа, «показать все» */
function apply() {
const q = input.value.trim();
input.value = q;
clearBtn.classList.toggle('hidden', !q);
hideDD();
onSearch(q);
}

/* Полная очистка — наш единственный крестик */
function clear() {
input.value = '';
clearBtn.classList.add('hidden');
hideDD();
onSearch('');
}

function pick(item) { hideDD(); onPick(item); }

$('[data-submit]', wrap).addEventListener('click', apply);
clearBtn.addEventListener('click', clear);
input.addEventListener('input', updateDD);
input.addEventListener('focus', () => { if (input.value.trim()) updateDD(); });
input.addEventListener('keydown', e => {
if (e.key === 'Escape') { hideDD(); return; }
if (dd.classList.contains('hidden')) { if (e.key === 'Enter') apply(); return; }
if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(matches.length - 1, active + 1); renderDD(); }
else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(-1, active - 1); renderDD(); }
else if (e.key === 'Enter') { e.preventDefault(); if (active >= 0 && matches[active]) pick(matches[active]); else apply(); }
});
ddList.addEventListener('click', e => {
const b = e.target.closest('[data-sid]');
if (!b) return;
const item = matches.find(m => m.id === b.dataset.sid);
if (item) pick(item);
});
ddAll.addEventListener('click', apply);

const onDocPointer = e => { if (!wrap.contains(e.target)) hideDD(); };
document.addEventListener('pointerdown', onDocPointer);

return {
el: wrap,
get value() { return input.value; },
/* Синхронизация из Store: не трогаем текст, пока пользователь печатает */
setValue(v) {
if (document.activeElement !== input) input.value = v ?? '';
clearBtn.classList.toggle('hidden', !input.value);
},
clear,
focus() { input.focus(); },
destroy() { document.removeEventListener('pointerdown', onDocPointer); }
};
}

export default { createSearchBar };