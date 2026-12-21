// js/views/collections/detail/hero.js
/* ============================================================
ONYX · Деталь альбома: текстовый блок героя.
Выделено из detailView.render() (партия B) по образцу
artist/hero.js: титул, подпись исполнителей, чипы метаданных.
Обложка (async-токен), фон и акцент остаются в оркестраторе —
как у профиля исполнителя.
Разметка чипов прежняя (.col-meta-chip), классы не менялись.
Чистый DOM-писатель: данные приходят аргументами, Store не знает.
Контракт: createDetailHero({refs}) → { paint(col, totals), destroy() }.
============================================================ */
import { icon } from '../../../utils/icons.js';
import { esc, fmtTime } from '../../../utils/helpers.js';
import { plural } from '../../../utils/strings.js';
import { artistLabel } from '../shared.js';

export function createDetailHero({ refs } = {}) {
  if (!refs) {
    console.warn('[Collections] hero: refs не переданы — блок не смонтирован');
    return { paint() {}, destroy() {} };
  }

  function paint(c, { tracks = [], count = 0, duration = 0 } = {}) {
    if (!c) return;
    refs.name.textContent = c.name;
    refs.artist.textContent = artistLabel(tracks);
    refs.meta.innerHTML = [
      ['music', `${count} ${plural('tracks', count)}`],
      ['clock', fmtTime(duration)],
    ].map(([ic, text]) => `<span class="col-meta-chip">${icon(ic)}<span>${esc(text)}</span></span>`).join('');
  }

  /* Слушателей и таймеров блок не держит — destroy для симметрии контракта. */
  return { paint, destroy() {} };
}

export default { createDetailHero };