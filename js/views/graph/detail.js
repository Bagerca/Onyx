// js/views/graph/detail.js
/* ============================================================
ONYX · ОСТРОВА СВЯЗЕЙ · КАРТОЧКА ИСПОЛНИТЕЛЯ.
Выделено из graphView.js по образцу collections/artist/hero.js:
чистый DOM-писатель с делегированием, состояние экрана приходит
хуками. Аватар берётся из общего кэша тайлов (URL сервиса).

Показывает: аватар, имя, бейдж объединения, метрики (треки,
автор, фиты, альбомы, связи, длительность), остров, сильные
связи с видом коллаборации и отметкой моста, действия.
Готов к переиспользованию на профиле артиста (TODO в artistView).
============================================================ */
import { icon } from '../../utils/icons.js';
import { esc, fmtTime } from '../../utils/helpers.js';
import { t, plural } from '../../utils/strings.js';

export function createGraphDetail({
  el, engine, avatars,
  getPrefs = () => ({ avatars: true }),
  onSelect = () => {},
  onPlay = () => {},
  onProfile = () => {},
  onFocus = () => {},
  onAvatars = () => {},
} = {}) {
  if (!el || !engine) {
    console.warn('[GraphDetail] el/engine не переданы — карточка не смонтирована');
    return { render() {}, destroy() {} };
  }

  let currentId = null;

  function render(id) {
    currentId = id || null;
    const n = currentId ? engine.byId.get(currentId) : null;
    if (!n) {
      el.innerHTML = `<div class="gd-empty">${icon('merge')}<p>${esc(t('graph.detail.hint'))}</p></div>`;
      return;
    }
    const prefs = getPrefs();
    const url = prefs.avatars ? avatars.getUrl(n) : null;
    const islIdx = engine.islandOf.get(n.id);
    const isl = islIdx != null ? engine.islands[islIdx] : null;

    const top = engine.links
      .filter(l => l.source === n.id || l.target === n.id)
      .sort((a, b) => b.vw - a.vw)
      .slice(0, 6)
      .map(l => {
        const other = engine.byId.get(l.source === n.id ? l.target : l.source);
        if (!other) return '';
        const kind = l.dashed ? 'album' : (l.author > 0 ? 'author' : 'feat');
        const mark = l.bridge ? `<i class="gd-bridge" title="${esc(t('graph.legend.bridge'))}">${icon('wave')}</i>` : '';
        return `<button type="button" class="gd-link" data-goto="${esc(other.id)}">
<span class="gd-dot gd-${kind}"></span><span class="gd-link-name">${esc(other.name)}</span>${mark}<b>${l.vw}</b>
</button>`;
      }).join('');

    el.innerHTML = `
<div class="gd-head">
<span class="gd-avatar${url ? ' has-art' : ''}">${url ? `<img src="${url}" alt="">` : icon(n.merged ? 'merge' : 'user')}</span>
<div class="gd-head-meta">
<div class="gd-name">${esc(n.name)}</div>
${n.merged ? `<span class="gd-merged">${esc(t('graph.detail.merged'))}</span>` : ''}
</div>
<button class="icon-btn gd-close" data-gd-close aria-label="${esc(t('common.close'))}">${icon('close')}</button>
</div>
<div class="gd-stats">
<span><b>${n.count}</b> ${plural('tracks', n.count)}</span>
<span><b>${n.mainCount}</b> ${esc(t('graph.detail.main'))}</span>
<span><b>${n.featCount}</b> ${esc(t('graph.detail.feat'))}</span>
<span><b>${n.albumCount}</b> ${plural('albums', n.albumCount)}</span>
<span><b>${n.degree}</b> ${esc(t('graph.detail.links'))}</span>
<span><b>${fmtTime(n.duration)}</b> ${esc(t('graph.detail.duration'))}</span>
</div>
${isl ? `<div class="gd-island">${icon('grid')}<span>${esc(t('graph.detail.island', { name: isl.top, n: isl.members.length }))}</span></div>` : ''}
${top ? `<div class="gd-top-label">${esc(t('graph.detail.top'))}</div><div class="gd-links">${top}</div>` : ''}
<p class="gd-note">${icon('info')}<span>${esc(t('graph.detail.avatarHint'))}</span></p>
<div class="gd-actions">
<button type="button" class="btn btn-s btn-primary" data-gd-play>${icon('play')}<span>${esc(t('graph.detail.play'))}</span></button>
<button type="button" class="btn btn-s" data-gd-profile>${icon('user')}<span>${esc(t('graph.detail.profile'))}</span></button>
<button type="button" class="btn btn-s" data-gd-focus>${icon('locate')}<span>${esc(t('graph.detail.focus'))}</span></button>
<button type="button" class="btn btn-s btn-ghost" data-gd-avatars>${icon('copy')}<span>${esc(t('graph.detail.avatars'))}</span></button>
</div>`;
  }

  const onClick = e => {
    const goto = e.target.closest('[data-goto]');
    if (goto) { onSelect(goto.dataset.goto); return; }
    if (e.target.closest('[data-gd-close]')) { onSelect(null); return; }
    const n = currentId ? engine.byId.get(currentId) : null;
    if (!n) return;
    if (e.target.closest('[data-gd-play]')) { onPlay(n); return; }
    if (e.target.closest('[data-gd-profile]')) { onProfile(n); return; }
    if (e.target.closest('[data-gd-focus]')) { onFocus(n); return; }
    if (e.target.closest('[data-gd-avatars]')) { onAvatars(n); }
  };
  el.addEventListener('click', onClick);

  return {
    render,
    get currentId() { return currentId; },
    destroy() { el.removeEventListener('click', onClick); },
  };
}

export default { createGraphDetail };