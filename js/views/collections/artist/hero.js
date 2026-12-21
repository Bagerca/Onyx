// js/views/collections/artist/hero.js
/* ============================================================
ONYX · Профиль исполнителя: текстовый блок героя.
Выделено из artistView.render(): лейбл шапки, имя, роли,
алиасы объединённой группы и чипы метаданных. Аватар и фон —
соседние модули (avatar.js / backdropLayers), порядок треков и
подписки остаются в оркестраторе.
Разметка чипов прежняя (.col-meta-chip), классы не менялись.
Контракт: createArtistHero({refs}) → { paint(group), destroy() }.
============================================================ */
import { icon } from '../../../utils/icons.js';
import { esc, fmtTime } from '../../../utils/helpers.js';
import { artistKey } from '../../../utils/credits.js';
import { t, plural } from '../../../utils/strings.js';

export function createArtistHero({ refs } = {}) {
  if (!refs) {
    console.warn('[Artist] hero: refs не переданы — блок не смонтирован');
    return { paint() {}, destroy() {} };
  }

  function paint(g) {
    if (!g) return;

    refs.headLabel.textContent = g.merged ? t('artists.mergedLabel') : t('artists.label');
    refs.name.textContent = g.name;
    refs.roles.textContent = t('artists.roles', { main: g.mainCount, feat: g.featCount });

    /* Алиасы: все имена объединённой группы, кроме отображаемого. */
    const aliases = g.merged
      ? (g.names || []).filter(n => artistKey(n) !== artistKey(g.name))
      : [];
    if (aliases.length) {
      refs.aliases.textContent = t('artists.aliases', { names: aliases.join(' · ') });
      refs.aliases.classList.remove('hidden');
    } else {
      refs.aliases.textContent = '';
      refs.aliases.classList.add('hidden');
    }

    const chips = [];
    if (g.merged) {
      const n = g.memberCount || (g.keys || []).length;
      chips.push(['user', `${n} ${plural('profiles', n)}`]);
    }
    chips.push(
      ['music', `${g.count} ${plural('tracks', g.count)}`],
      ['clock', fmtTime(g.duration)],
      ['disc', `${g.albumCount} ${plural('albums', g.albumCount)}`],
    );
    refs.meta.innerHTML = chips
      .map(([ic, text]) => `<span class="col-meta-chip">${icon(ic)}<span>${esc(text)}</span></span>`)
      .join('');
  }

  /* Слушателей и таймеров блок не держит — destroy для симметрии контракта. */
  return { paint, destroy() {} };
}

export default { createArtistHero };