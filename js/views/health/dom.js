// js/views/health/dom.js
/* ============================================================
ONYX · Настройка треков: разметка и ссылки.
Выделено из healthView.js (был ~330 строк: разметка + дашборд +
фильтры + список + два массовых сценария в одном замыкании).
Классы и data-атрибуты перенесены ДОСЛОВНО — css/health.css,
components/base.css (.view/.view-scroll) и shell.css
(.scan-banner/.scan-bar) не меняются.
Здесь только DOM: шаблон и refs. Логики нет.
============================================================ */
import { icon } from '../../utils/icons.js';
import { $, esc } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';

export function buildHealthDom({ search = '' } = {}) {
  const el = document.createElement('section');
  el.className = 'view';
  el.innerHTML = `
<header class="view-head">
<button class="icon-btn" data-back>${icon('back')}</button>
<div class="grow"><h1 class="view-title">${esc(t('health.title'))}</h1><div class="view-sub">${esc(t('health.subtitle'))}</div></div>
</header>
<div class="view-scroll health-scroll">
<div class="card health-dash">
<div class="health-ring" data-ring><span data-ring-num></span></div>
<div class="health-stats">
<div class="health-stat"><b data-total></b><span>${esc(t('health.total'))}</span></div>
<div class="health-stat ok"><b data-ok></b><span>${esc(t('health.complete'))}</span></div>
<div class="health-stat warn"><b data-bad></b><span>${esc(t('health.withIssues'))}</span></div>
</div>
<div class="health-bar"><i data-bar></i></div>
<div class="health-actions">
<button class="btn btn-s" data-fixtitles>${icon('tag')}<span>${esc(t('health.fixTitles'))}</span></button>
<button class="btn btn-s" data-normalize>${icon('edit')}<span>${esc(t('health.normalizeNames'))}</span></button>
</div>
</div>
<div class="scan-banner hidden" data-rename-banner>
<div class="scan-banner-top"><span class="loader-squares"><i></i><i></i><i></i></span><span data-rename-label>${esc(t('health.normalizeProgress'))}</span><span class="num" data-rename-num>0/0</span></div>
<div class="scan-bar"><i data-rename-bar></i></div>
<div class="set-actions"><button class="btn btn-s btn-ghost" data-rename-cancel>${esc(t('common.cancel'))}</button></div>
</div>
<div class="chips health-filters" data-filters></div>
<div class="lib-top">
<div class="searchbar">${icon('search')}<input class="input" data-search type="search" placeholder="${esc(t('library.search'))}" value="${esc(search)}"></div>
<button class="icon-btn" data-sort title="${esc(t('sort.title'))}">${icon('filter')}</button>
</div>
<div class="vlist health-list" data-list></div>
<div class="empty hidden" data-empty></div>
</div>`;

  const refs = {
    root: el,
    back: $('[data-back]', el),
    ring: $('[data-ring]', el),
    ringNum: $('[data-ring-num]', el),
    total: $('[data-total]', el),
    ok: $('[data-ok]', el),
    bad: $('[data-bad]', el),
    bar: $('[data-bar]', el),
    fixTitles: $('[data-fixtitles]', el),
    normalize: $('[data-normalize]', el),
    renameBanner: $('[data-rename-banner]', el),
    renameLabel: $('[data-rename-label]', el),
    renameNum: $('[data-rename-num]', el),
    renameBar: $('[data-rename-bar]', el),
    renameCancel: $('[data-rename-cancel]', el),
    filters: $('[data-filters]', el),
    search: $('[data-search]', el),
    sort: $('[data-sort]', el),
    list: $('[data-list]', el),
    empty: $('[data-empty]', el),
  };

  return { el, refs };
}

export default { buildHealthDom };