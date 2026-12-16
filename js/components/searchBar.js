// js/components/searchBar.js
/* ============================================================
ONYX · Универсальный поисковый бар с выпадающими подсказками.
Один компонент для библиотеки и коллекций.
МЕНЮ ВЕДЁТ components/dropdown.js (реестр «одно открытое»,
клавиатура, клик-вне, позиционирование вверх/вниз) — своей
логики списка здесь больше нет.
Публичный API прежний: createSearchBar({...}) → {el, value,
setValue, clear, focus, destroy}.
· Лупа — кнопка «Искать» (аналог Enter на ПК).
· Нативный крестик input[type=search] скрыт классом search-input.
· Enter по подсказке — выбрать; Enter без выбора — применить фильтр.
· paintRow зовётся один раз на состав выдачи, не на каждый ↑/↓.
============================================================ */
import { icon } from '../utils/icons.js';
import { $, esc, debounce } from '../utils/helpers.js';
import { t } from '../utils/strings.js';
import { createDropdown } from './dropdown.js';

/**
 * @param {Object} opts
 * @param {string} opts.placeholder
 * @param {string} [opts.value]
 * @param {(q:string)=>{list:Array,total:number}} opts.suggest
 * @param {(item:any,active:boolean)=>string} opts.renderRow
 * @param {(item:any,listEl:HTMLElement)=>void} [opts.paintRow]
 * @param {(q:string)=>void} opts.onSearch
 * @param {(item:any)=>void} opts.onPick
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
  allLabel = null,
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
  const ddEl = $('[data-dd]', wrap);
  const ddList = $('[data-dd-list]', wrap);
  const ddAll = $('[data-dd-all]', wrap);
  const clearBtn = $('[data-clear]', wrap);
  let total = 0;

  const dd = createDropdown({
    root: wrap,
    anchor: wrap,
    menu: ddEl,
    list: ddList,
    minH: 160,
    maxH: 320,
    reserve: 48,                       // футер «Показать все»
    emptyHtml: `<div class="search-none">${esc(emptyText || t('search.none'))}</div>`,
    renderItem: (it, active) => renderRow(it, active),
    onPick: it => onPick(it),
    canOpen: () => !!input.value.trim(),
    onRender: items => {
      if (!paintRow) return;
      for (const it of items) {
        try { paintRow(it, ddList); }
        catch (e) { console.warn('[SearchBar] paintRow', e && e.message); }
      }
    },
  });

  const updateDD = debounce(() => {
    const q = input.value;
    clearBtn.classList.toggle('hidden', !q);
    if (!q.trim()) { dd.close(); return; }
    try {
      const res = suggest(q) || {};
      const list = res.list || [];
      total = res.total || 0;
      ddAll.textContent = allLabel ? allLabel(total) : t('search.all', { n: total });
      ddAll.classList.toggle('hidden', total === 0);
      dd.setItems(list, { active: -1 });
    } catch (e) {
      console.error('[SearchBar] suggest', e);
      dd.close();
    }
  }, 120);

  /* Применить фильтр — Enter, лупа, «показать все» */
  function apply() {
    const q = input.value.trim();
    input.value = q;
    clearBtn.classList.toggle('hidden', !q);
    dd.close();
    onSearch(q);
  }

  function clear() {
    input.value = '';
    clearBtn.classList.add('hidden');
    dd.close();
    onSearch('');
  }

  $('[data-submit]', wrap).addEventListener('click', apply);
  clearBtn.addEventListener('click', clear);
  ddAll.addEventListener('click', apply);
  input.addEventListener('input', updateDD);
  input.addEventListener('focus', () => { if (input.value.trim()) updateDD(); });
  input.addEventListener('keydown', e => {
    if (dd.handleKey(e, updateDD)) { e.preventDefault(); return; }
    if (e.key === 'Enter') { e.preventDefault(); apply(); }
  });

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
    destroy() { dd.destroy(); },
  };
}

export default { createSearchBar };