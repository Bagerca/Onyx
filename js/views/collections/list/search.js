// js/views/collections/list/search.js
/* ============================================================
ONYX · Поиск по коллекциям (альбомы / исполнители).
Выделено из listView: searchBar + suggest/renderRow/paintRow.
Поведение прежнее: подсказки ранжируются общими правилами
(COLLECTION_RULES / ARTIST_RULES — профили находятся и по именам
участников объединённой группы), обложки подсказок берутся из
ОБЩЕГО кэша covers (сетка и поиск не грузят арт дважды).
Разметка строки — trackCard.searchRowHtml (канон проекта).
ИЗМЕНЕНО (партия U1b-2): селектор слота обложки подсказки
экранируется ОБЩИМ cssEscape из helpers (fallback для старых
WebView без CSS.escape).
Контракт: createCollectionSearch({value, getMode, covers,
onSearch, onPick}) → { el, setValue, destroy }.
============================================================ */
import collectionService from '../../../services/collectionService.js';
import { createSearchBar } from '../../../components/searchBar.js';
import { searchRowHtml } from '../../../components/trackCard.js';
import { COLLECTION_RULES, ARTIST_RULES, rankSearch } from '../../../utils/search.js';
import { icon } from '../../../utils/icons.js';
import { esc, cssEscape } from '../../../utils/helpers.js';
import { t, plural } from '../../../utils/strings.js';
import { artistLabel } from '../shared.js';

export function createCollectionSearch({
  value = '',
  getMode,
  covers,
  onSearch = () => {},
  onPick = () => {},
} = {}) {
  let alive = true;
  const albums = () => getMode() === 'albums';
  const sb = createSearchBar({
    placeholder: t('collections.search'),
    value,
    suggest: q => rankSearch(
      albums() ? collectionService.list() : collectionService.artists(),
      q,
      albums() ? COLLECTION_RULES : ARTIST_RULES,
      { limit: 5 }
    ),
    renderRow: (it, active) => {
      if (albums()) {
        const { count, duration } = collectionService.totals(it);
        return searchRowHtml({
          id: it.id, active,
          cover: icon('disc'),
          title: it.name,
          sub: `${esc(artistLabel(collectionService.tracksOf(it)))} · ${count} ${plural('tracks', count)}`,
          dur: duration,
        });
      }
      return searchRowHtml({
        id: it.id, active,
        cover: icon('user'),
        title: it.name,
        sub: esc(t('artists.roles', { main: it.mainCount, feat: it.featCount })),
        dur: it.duration,
      });
    },
    paintRow: async (it, listEl) => {
      const url = await covers.resolve(it);
      if (!alive || !url) return;
      const el = listEl.querySelector(`[data-scover="${cssEscape(it.id)}"]`);
      if (el) el.innerHTML = `<img src="${url}" alt="">`;
    },
    onSearch,
    onPick,
  });
  return {
    el: sb.el,
    setValue(v) { sb.setValue(v); },
    destroy() {
      alive = false;
      sb.destroy();
    },
  };
}
export default { createCollectionSearch };