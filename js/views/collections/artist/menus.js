// js/views/collections/artist/menus.js
/* ============================================================
ONYX · Профиль исполнителя: меню строки и меню шапки.
ИЗМЕНЕНО (УНИФИКАЦИЯ): меню строки — тонкая обвязка ЕДИНОГО
openTrackMenu с модификатором reorder (Выше/Ниже, гаснут на
краях списка). Прежние extras (Играть · Выше · Ниже) удалены:
«Играть» не нужен (тап по строке запускает трек), а порядок
теперь декларативный модификатор, как у альбома. Базовые пункты
общие с библиотекой и альбомом (В очередь · Подробнее).
Сигнатура openArtistRowMenu сохранена (ids/index/onMove)
+ аддитивный source для продолжения очереди.
Меню шапки не менялось (аватары/объединение — его территория).
============================================================ */
import { sheetMenu } from '../../../components/modal.js';
import { openTrackMenu } from '../../../components/trackMenu.js';
import { t } from '../../../utils/strings.js';

/** Меню строки: единый билдер + порядок треков профиля. */
export function openArtistRowMenu(track, {
  ids = [],
  index = 0,
  onMove = () => {},
  source = null,
} = {}) {
  if (!track) return null;
  return openTrackMenu(track, {
    source,
    reorder: { index, count: ids.length, onMove },
  });
}

/** Меню шапки: слушать / вперемешку / порядок / аватары / объединение. */
export function openArtistHeaderMenu(group, {
  onPlay = () => {},
  onShuffle = () => {},
  canReset = false,
  onReset = () => {},
  onAvatars = () => {},
  onMerge = () => {},
  onUnmerge = () => {},
} = {}) {
  if (!group) return null;
  const items = [
    { icon: 'play', label: t('collections.play'), onClick: onPlay },
    { icon: 'shuffle', label: t('collections.shuffle'), onClick: onShuffle },
  ];
  if (canReset) {
    items.push({ icon: 'refresh', label: t('library.sort.title'), onClick: onReset });
  }
  if (group.merged) {
    items.push({ icon: 'user', label: t('artists.avatarsManage'), onClick: onAvatars });
  }
  items.push({
    icon: 'merge',
    label: group.merged ? t('artists.mergeMore') : t('artists.merge'),
    onClick: onMerge,
  });
  if (group.merged) {
    items.push({ icon: 'refresh', label: t('artists.unmerge'), danger: true, onClick: onUnmerge });
  }
  return sheetMenu({ title: group.name, items });
}
export default { openArtistRowMenu, openArtistHeaderMenu };