// js/components/miniPlayer/dom.js
/* ============================================================
ONYX · Мини-плеер: разметка и ссылки.
Выделено из components/miniPlayer.js (был ~380 строк: разметка +
видимость + замер липкой панели + свайп + dismiss/undo + покраска).
Классы и data-атрибуты перенесены ДОСЛОВНО — css/components/shell.css
(.miniplayer/.mini-dismiss/.mini-cover/.mini-meta/.mini-progress) и
components/miniProgress.js (легаси-узел [data-mini-progress]) не
меняются: полоса прогресса принадлежит только miniProgress.
Здесь только DOM: шаблон и refs. Логики нет.
============================================================ */
import { icon } from '../../utils/icons.js';
import { $, esc } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';

/** Разметка хотбара. Владелец вставляет её в оболочку. */
export function miniPlayerHtml() {
  return `
<div class="miniplayer hidden" data-mini role="button" tabindex="0" aria-label="${esc(t('player.nowPlaying'))}">
<div class="mini-dismiss" data-mini-dismiss aria-hidden="true"><span class="mini-dismiss-ic" data-dismiss-ic>${icon('close')}</span><span>${esc(t('player.dismissHint'))}</span></div>
<i class="mini-progress" data-mini-progress></i>
<div class="mini-cover" data-mini-cover>${icon('music')}</div>
<div class="mini-meta"><div class="mini-title" data-mini-title></div><div class="mini-artist" data-mini-artist></div></div>
<button class="icon-btn" data-mini-locate aria-label="${esc(t('player.locate'))}" title="${esc(t('player.locate'))}">${icon('locate')}</button>
<button class="icon-btn" data-mini-play aria-label="play/pause">${icon('play')}</button>
<button class="icon-btn" data-mini-next aria-label="next">${icon('next')}</button>
</div>`;
}

/** Ссылки на узлы хотбара (root — оболочка приложения). */
export function collectMiniRefs(root) {
  return {
    el: $('[data-mini]', root),
    cover: $('[data-mini-cover]', root),
    title: $('[data-mini-title]', root),
    artist: $('[data-mini-artist]', root),
    locate: $('[data-mini-locate]', root),
    play: $('[data-mini-play]', root),
    next: $('[data-mini-next]', root),
    dismissIc: $('[data-dismiss-ic]', root),
  };
}

export default { miniPlayerHtml, collectMiniRefs };