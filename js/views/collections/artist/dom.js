// js/views/collections/artist/dom.js
/* ============================================================
ONYX · Профиль исполнителя: разметка и ссылки.
Выделено из artistView.js (был ~600 строк: шаблон + герой +
аватар + акцент + порядок + меню + locate в одном замыкании).
Классы и data-атрибуты перенесены ДОСЛОВНО — css/collections.css
и components/trackList не меняются.
Здесь только DOM: шаблон и refs. Логики нет.
============================================================ */
import { icon } from '../../../utils/icons.js';
import { $, esc } from '../../../utils/helpers.js';
import { t } from '../../../utils/strings.js';

export function buildArtistDom() {
  const el = document.createElement('section');
  el.className = 'view col-detail';
  el.innerHTML = `
<div class="col-backdrop" aria-hidden="true">
<img data-bd-a alt=""><img data-bd-b alt="">
<i class="col-backdrop-aurora"></i><i class="col-backdrop-dim"></i>
</div>
<header class="view-head col-head">
<button class="icon-btn" data-back aria-label="${esc(t('editor.back'))}">${icon('back')}</button>
<div class="grow"><div class="col-head-label" data-headlabel>${esc(t('artists.label'))}</div></div>
<button class="icon-btn" data-menu aria-label="${esc(t('menu.details'))}">${icon('more')}</button>
</header>
<div class="col-hero">
<div class="col-hero-art is-artist" data-art>
<img class="col-hero-back hidden" data-back-art alt="" aria-hidden="true">
<button class="col-hero-cover is-artist is-empty" data-cover type="button">${icon('user')}</button>
</div>
<div class="col-hero-info">
<h1 class="col-hero-title" data-name></h1>
<div class="col-hero-artist" data-roles></div>
<div class="col-hero-aliases hidden" data-aliases></div>
<div class="col-meta-chips" data-meta></div>
</div>
<div class="col-hero-actions">
<button class="btn btn-primary col-play" data-play>${icon('play')}<span>${esc(t('collections.play'))}</span></button>
<button class="btn col-side" data-shuffle>${icon('shuffle')}<span class="btn-label">${esc(t('collections.shuffle'))}</span></button>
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
    shuffle: $('[data-shuffle]', el),
    art: $('[data-art]', el),
    backArt: $('[data-back-art]', el),
    cover: $('[data-cover]', el),
    name: $('[data-name]', el),
    headLabel: $('[data-headlabel]', el),
    aliases: $('[data-aliases]', el),
    roles: $('[data-roles]', el),
    meta: $('[data-meta]', el),
    play: $('[data-play]', el),
    list: $('[data-list]', el),
    empty: $('[data-empty]', el),
  };

  return { el, refs };
}

export default { buildArtistDom };