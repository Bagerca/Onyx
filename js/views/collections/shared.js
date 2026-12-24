// js/views/collections/shared.js
/* ============================================================
ONYX · Коллекции: общее для списка, детали и профиля.
ИЗМЕНЕНО (ОЧЕРЕДЬ = ТОЛЬКО РУЧНОЕ): «Слушать»/«Вперемешку»
больше НЕ кладут коллекцию в очередь. Запуск идёт через
player.playTrack с ИСТОЧНИКОМ: альбом/профиль (живой порядок
экрана) либо снимок списка {kind:'list', ids} для shuffle —
перемешанный порядок фиксируется и продолжение идёт по нему.
Когда ручная очередь закончится, воспроизведение продолжится
из этого источника, а не из всей папки.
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

/** Источник очереди для коллекции: профиль (есть key) или альбом. */
export function sourceOf(c) {
  if (!c) return { kind: 'library' };
  return c.key
    ? { kind: 'artist', key: c.key, name: c.name || '' }
    : { kind: 'album', key: c.id, name: c.name || '' };
}

/** Единый явный запуск коллекции: играть, НЕ наполнять очередь. */
export function playCollectionTracks(c, { shuffle = false } = {}) {
  if (!c) return;
  let ids = c.trackIds.filter(x => store.findTrack(x));
  if (!ids.length) { toast(t('collections.emptyPlay'), 'warning'); return; }
  let source = sourceOf(c);
  if (shuffle) {
    ids = ids.slice();
    for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    /* Перемешанный порядок — снимок: продолжение обязано идти
       по нему, а не перетасовываться заново на каждом треке. */
    source = { kind: 'list', ids, name: c.name || '' };
  }
  player.playTrack(ids[0], { autoplay: true, source });
  router.navigate('/track/' + ids[0]);
}

// TODO: Future Enhancement — «Играть далее» для всей коллекции
// (массовое добавление в очередь через addManyToQueue).
export default { artistLabel, groupNames, sourceOf, playCollectionTracks };