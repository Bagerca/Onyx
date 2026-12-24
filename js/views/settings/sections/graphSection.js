// js/views/settings/sections/graphSection.js
/* ============================================================
ONYX · Секция «Острова связей»: строка-ссылка на карту (#/graph),
живое число исполнителей и подсказка про аватары/связи.
Контракт секции { el, destroy } — как у остальных секций.
============================================================ */
import store from '../../../store.js';
import router from '../../../router.js';
import collectionService from '../../../services/collectionService.js';
import { sectionCard, linkRow, hintText } from '../../../components/controls.js';
import { debounce } from '../../../utils/helpers.js';
import { t, fmtNum } from '../../../utils/strings.js';

export function create() {
  const card = sectionCard(t('graph.title'), 'merge');
  const open = linkRow({
    name: t('graph.open'),
    desc: t('graph.openDesc'),
    value: '…',
    onClick: () => router.navigate('/graph'),
  });
  card.add(open, hintText(t('graph.hint')));

  function refresh() {
    try { open.set(fmtNum(collectionService.artists().length)); }
    catch (e) { console.warn('[Settings] счётчик графа:', e && e.message); }
  }
  const refreshDebounced = debounce(refresh, 300);
  refresh();

  const un = store.subscribe(['library'], refreshDebounced, s => [s.library.tracks]);
  const onArtistsChanged = () => refreshDebounced();
  window.addEventListener('onyx:artists-changed', onArtistsChanged);

  return {
    el: card.el,
    destroy() {
      un();
      window.removeEventListener('onyx:artists-changed', onArtistsChanged);
    },
  };
}

export default { create };