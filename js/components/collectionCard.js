// js/components/collectionCard.js
/* ============================================================
ONYX · ФАБРИКА карточек коллекций — единственный источник разметки.
Раньше ~45 строк шаблона жили внутри listView.cardHtml: любой
редизайн карточки означал правку экрана. Теперь разметка здесь
(тот же принцип, что у trackCard.js для строк треков).
Классы и data-атрибуты перенесены ДОСЛОВНО — css/collections.css
и делегирование сетки не меняются:
.col-card / .is-artist / .col-card-cover / .is-duo /
.col-card-front / .col-card-back / .col-duo-badge /
.col-card-body / .col-card-name / .col-card-artist /
.col-card-meta / .col-card-more, [data-cid] [data-akey] [data-aid]
[data-ccover] [data-cfront] [data-cback] [data-cmore] [data-amore].
Модуль ЧИСТЫЙ: не знает ни про Store, ни про сервисы. Данные
(обложка, подпись авторов, счётчики) приходят аргументами —
их считает вызывающий.
============================================================ */
import { icon } from '../utils/icons.js';
import { esc, fmtTime } from '../utils/helpers.js';
import { t, plural } from '../utils/strings.js';

function imgHtml(url) {
  return `<img src="${url}" alt="" loading="lazy">`;
}

/** Карточка альбома (персистентная коллекция). */
export function albumCardHtml(col, { url = null, artist = '', count = 0, duration = 0 } = {}) {
  if (!col) return '';
  const inner = url ? imgHtml(url) : icon('disc');
  return `
<article class="col-card" data-cid="${esc(col.id)}" role="button" tabindex="0">
<div class="col-card-cover" data-ccover="${esc(col.id)}">${inner}</div>
<div class="col-card-body">
<div class="col-card-name">${esc(col.name)}</div>
<div class="col-card-artist">${esc(artist)}</div>
<div class="col-card-meta">${count} ${plural('tracks', count)} · ${fmtTime(duration)}</div>
</div>
<button class="icon-btn col-card-more" data-cmore="${esc(col.id)}" aria-label="menu">${icon('more')}</button>
</article>`;
}

/**
 * Карточка профиля исполнителя (производная группа).
 * Объединённый профиль — двойная обложка + бейдж числа профилей.
 */
export function artistCardHtml(group, { url = null, backUrl = null } = {}) {
  if (!group) return '';
  const merged = !!group.merged;
  const inner = url ? imgHtml(url) : icon('user');

  let coverBlock;
  if (merged) {
    const n = group.memberCount || (group.keys || []).length || 2;
    const duoLabel = `${n} ${plural('profiles', n)}`;
    coverBlock = `
<div class="col-card-cover is-duo" data-ccover="${esc(group.id)}">
<span class="col-card-back" data-cback="${esc(group.id)}" aria-hidden="true">${backUrl ? imgHtml(backUrl) : ''}</span>
<span class="col-card-front" data-cfront="${esc(group.id)}">${inner}</span>
<span class="col-duo-badge" title="${esc(duoLabel)}" aria-label="${esc(duoLabel)}">${icon('user')}<span>${n}</span></span>
</div>`;
  } else {
    coverBlock = `<div class="col-card-cover" data-ccover="${esc(group.id)}">${inner}</div>`;
  }

  return `
<article class="col-card is-artist" data-akey="${esc(group.key)}" data-aid="${esc(group.id)}" role="button" tabindex="0">
${coverBlock}
<div class="col-card-body">
<div class="col-card-name">${esc(group.name)}</div>
<div class="col-card-artist">${esc(t('artists.roles', { main: group.mainCount, feat: group.featCount }))}</div>
<div class="col-card-meta">${group.count} ${plural('tracks', group.count)} · ${fmtTime(group.duration)}</div>
</div>
<button class="icon-btn col-card-more" data-amore="${esc(group.key)}" aria-label="menu">${icon('more')}</button>
</article>`;
}

// TODO: Future Enhancement — вариант 'compact' для плотной ступени.
export default { albumCardHtml, artistCardHtml };