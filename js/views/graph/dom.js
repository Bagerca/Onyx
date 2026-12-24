// js/views/graph/dom.js
/* ============================================================
ONYX · ОСТРОВА СВЯЗЕЙ · РАЗМЕТКА И ССЫЛКИ.
Выделено из graphView.js по образцу collections/artist/dom.js.
Классы и data-атрибуты — контракт с css/graph.css, gestures.js и
controls.js (boundary '.graph-side-scroll'); менять их молча
нельзя. Здесь только DOM, логики нет.
============================================================ */
import { icon } from '../../utils/icons.js';
import { $, esc } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';

export function buildGraphDom() {
  const el = document.createElement('section');
  el.className = 'view graph-view';
  el.innerHTML = `
<header class="graph-head">
<button class="icon-btn" data-back aria-label="${esc(t('editor.back'))}" title="${esc(t('editor.back'))}">${icon('back')}</button>
<div class="graph-head-meta">
<h1 class="graph-title">${esc(t('graph.title'))}</h1>
<div class="graph-sub">${esc(t('graph.subtitle'))}</div>
</div>
<div class="graph-chips" data-chips></div>
<div class="graph-search-slot" data-search-slot></div>
<div class="graph-head-actions">
<button class="icon-btn" data-fit aria-label="${esc(t('graph.fit'))}" title="${esc(t('graph.fit'))}">${icon('locate')}</button>
<button class="icon-btn" data-pause aria-pressed="false" aria-label="${esc(t('graph.pause'))}" title="${esc(t('graph.pause'))}">${icon('pause')}</button>
<button class="icon-btn" data-export aria-label="${esc(t('graph.export'))}" title="${esc(t('graph.export'))}">${icon('download')}</button>
</div>
</header>
<div class="graph-body">
<div class="graph-stage" data-stage>
<i class="graph-orb graph-orb-a" aria-hidden="true"></i>
<i class="graph-orb graph-orb-b" aria-hidden="true"></i>
<i class="graph-grain" aria-hidden="true"></i>
<canvas data-canvas aria-label="${esc(t('graph.title'))}"></canvas>
<div class="graph-tooltip hidden" data-tooltip role="status"></div>
<div class="graph-legend" aria-hidden="true">
<span class="gl-item"><i class="gl-line gl-author"></i>${esc(t('graph.legend.author'))}</span>
<span class="gl-item"><i class="gl-line gl-feat"></i>${esc(t('graph.legend.feat'))}</span>
<span class="gl-item"><i class="gl-line gl-album"></i>${esc(t('graph.legend.album'))}</span>
<span class="gl-item"><i class="gl-line gl-bridge"></i>${esc(t('graph.legend.bridge'))}</span>
</div>
<div class="graph-hint muted">${esc(t('graph.controlsHint'))}</div>
<div class="graph-lonely hidden" data-lonely>${esc(t('graph.lonely'))}</div>
</div>
<aside class="graph-side">
<div class="graph-side-scroll" data-side>
<div class="graph-detail" data-detail></div>
<div data-controls></div>
</div>
</aside>
</div>`;

  const refs = {
    root: el,
    back: $('[data-back]', el),
    fit: $('[data-fit]', el),
    pause: $('[data-pause]', el),
    export: $('[data-export]', el),
    chips: $('[data-chips]', el),
    searchSlot: $('[data-search-slot]', el),
    stage: $('[data-stage]', el),
    canvas: $('[data-canvas]', el),
    tooltip: $('[data-tooltip]', el),
    lonely: $('[data-lonely]', el),
    side: $('[data-side]', el),
    detail: $('[data-detail]', el),
    controls: $('[data-controls]', el),
  };
  return { el, refs };
}

export default { buildGraphDom };