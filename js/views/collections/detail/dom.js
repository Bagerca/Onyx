// js/views/collections/detail/dom.js
/* ============================================================
ONYX · Деталь альбома: разметка и ссылки.
Выделено из detailView.js (рефакторинг, партия B) по образцу
artist/dom.js. Классы и data-атрибуты перенесены ДОСЛОВНО —
css/collections.css (.col-detail/.col-hero/.col-list) и
components/trackList не меняются.
Здесь только DOM: шаблон и refs. Логики нет.
============================================================ */
import { icon } from '../../../utils/icons.js';
import { $, esc } from '../../../utils/helpers.js';
import { t } from '../../../utils/strings.js';

export function buildDetailDom() {
  const el = document.createElement('section');
  el.className = 'view col-detail';
  el.innerHTML = `
<div class="col-backdrop" aria-hidden="true">
<img data-bd-a alt=""><img data-bd-b alt="">
<i class="col-backdrop-aurora"></i><i class="col-backdrop-dim"></i>
</div>
<header class="view-head col-head">
<button class="icon-btn" data-back aria-label="${esc(t('editor.back'))}">${icon('back')}</button>
<div class="grow"><div class="col-head-label">${esc(t('collections.detail'))}</div></div>
<button class="icon-btn" data-menu aria-label="${esc(t('menu.details'))}">${icon('more')}</button>
</header>
<div class="col-hero">
<div class="col-hero-art">
<div class="col-hero-cover" data-cover>${icon('disc')}</div>
</div>
<div class="col-hero-info">
<h1 class="col-hero-title" data-name></h1>
<div class="col-hero-artist" data-artist></div>
<div class="col-meta-chips" data-meta></div>
</div>
<div class="col-hero-actions">
<button class="btn btn-primary col-play" data-play>${icon('play')}<span>${esc(t('collections.play'))}</span></button>
<button class="btn col-side" data-shuffle>${icon('shuffle')}<span class="btn-label">${esc(t('collections.shuffle'))}</span></button>
<button class="btn col-side" data-add>${icon('plus')}<span class="btn-label">${esc(t('collections.addTracks'))}</span></button>
</div>
</div>
<div class="vlist col-list" data-list></div>
<div class="empty hidden" data-empty></div>`;
  const refs = {
    root: el,
    bdA: $('[data-bd-a]', el),
    bdB: $('[data-bd-b]', el),
    back: $('[data-back]', el),
    menu: $('[data-menu]', el),
    cover: $('[data-cover]', el),
    name: $('[data-name]', el),
    artist: $('[data-artist]', el),
    meta: $('[data-meta]', el),
    play: $('[data-play]', el),
    shuffle: $('[data-shuffle]', el),
    add: $('[data-add]', el),
    list: $('[data-list]', el),
    empty: $('[data-empty]', el),
  };
  return { el, refs };
}

export default { buildDetailDom };