// js/views/collections/list/dom.js
/* ============================================================
ONYX · Список коллекций: разметка и ссылки.
Выделено из listView.js. Классы и data-атрибуты перенесены
ДОСЛОВНО (css/components/controls.css .lib-top/.segmented,
css/collections.css .col-modes/.col-grid) — экран не менялся.
Здесь только DOM: шаблон и refs. Логики нет.
============================================================ */
import { icon } from '../../../utils/icons.js';
import { $, esc } from '../../../utils/helpers.js';
import { t } from '../../../utils/strings.js';

export function buildListDom() {
  const el = document.createElement('section');
  el.className = 'view';
  el.innerHTML = `
<div class="lib-top" data-libtop>
<button class="icon-btn" data-sort title="${esc(t('sort.title'))}">${icon('filter')}</button>
<button class="icon-btn" data-import title="${esc(t('collections.import'))}">${icon('download')}</button>
<button class="icon-btn" data-create title="${esc(t('collections.create'))}">${icon('folderPlus')}</button>
</div>
<div class="segmented col-modes" data-modes role="group" aria-label="${esc(t('collections.title'))}">
<button type="button" data-mode="albums">${icon('disc')}<span class="seg-label">${esc(t('collections.mode.albums'))}</span></button>
<button type="button" data-mode="artists">${icon('user')}<span class="seg-label">${esc(t('collections.mode.artists'))}</span></button>
</div>
<div class="view-scroll"><div class="col-grid" data-grid></div><div class="empty hidden" data-empty></div></div>`;

  const refs = {
    root: el,
    libTop: $('[data-libtop]', el),
    sort: $('[data-sort]', el),
    importBtn: $('[data-import]', el),
    createBtn: $('[data-create]', el),
    modes: $('[data-modes]', el),
    scroll: $('.view-scroll', el),
    grid: $('[data-grid]', el),
    empty: $('[data-empty]', el),
  };

  return { el, refs };
}

export default { buildListDom };