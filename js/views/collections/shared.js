// js/views/collections/shared.js
/* ============================================================
ONYX · Коллекции: общее для списка, детали и профиля.
Раньше жило внутри одного 27-КБ файла и дублировалось между
mountList и mountDetail (playCollection + playAll).
Теперь один источник: подпись исполнителей и единый запуск
коллекции с опциональным shuffle.
yearRange УДАЛЁН: годы больше не выводятся ни на странице
альбома, ни на профиле исполнителя — мёртвый код не держим.
ИЗМЕНЕНО (декомпозиция): добавлен groupNames(group) — имена для
перебора аватаров. Прежде copies namesOf жили в artistView,
listView и mergeDialog; правило одно: у объединённой группы все
участники (первичное имя первым), у обычной — одно.
============================================================ */
import store from '../../store.js';
import router from '../../router.js';
import player from '../../components/player.js';
import { toast } from '../../components/modal.js';
import { t } from '../../utils/strings.js';

/** «A, B» для 1–2 авторов, иначе «Разные исполнители». */
export function artistLabel(tracks) {
  const counts = new Map();
  for (const tr of tracks) {
    const n = (tr.artist || '').trim();
    if (n) counts.set(n, (counts.get(n) || 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(x => x[0]);
  if (!sorted.length) return t('library.unknownArtist');
  if (sorted.length <= 2) return sorted.join(', ');
  return t('collections.variousArtists');
}

/** Имена группы в порядке приоритета аватара (первичное — первым). */
export function groupNames(g) {
  return (g && g.merged && Array.isArray(g.names) && g.names.length)
    ? g.names
    : [g && g.name].filter(Boolean);
}

/** Единый запуск коллекции (бывшие playCollection + playAll). */
export function playCollectionTracks(c, { shuffle = false } = {}) {
  if (!c) return;
  let ids = c.trackIds.filter(x => store.findTrack(x));
  if (!ids.length) { toast(t('collections.emptyPlay'), 'warning'); return; }
  if (shuffle) {
    ids = ids.slice();
    for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  }
  player.setQueue(ids, ids[0]);
  router.navigate('/track/' + ids[0]);
}

// TODO: Future Enhancement — «Играть далее» для всей коллекции.
export default { artistLabel, groupNames, playCollectionTracks };