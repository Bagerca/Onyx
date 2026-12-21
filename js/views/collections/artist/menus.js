// js/views/collections/artist/menus.js
/* ============================================================
ONYX · Профиль исполнителя: меню строки и меню шапки.
Выделено из artistView. Здесь только СОСТАВ пунктов и их
формулировки/иконки — состояние экрана (порядок, навигация
после merge, доступ к сервисам) остаётся в оркестраторе и
приходит хуками. Классы/data-атрибуты и порядок пунктов прежние.
НОВОЕ: пункт «Аватары профилей…» (хук onAvatars) — только у
объединённого профиля. Он открывает шторку с состоянием файла
каждого участника: прежде имя файла второго ника было негде
взять, и добавить ему картинку было невозможно.
Контракт:
  openArtistRowMenu(track, {ids, index, onMove})
  openArtistHeaderMenu(group, {onPlay, onShuffle, canReset, onReset,
                               onAvatars, onMerge, onUnmerge})
============================================================ */
import { sheetMenu } from '../../../components/modal.js';
import { openTrackMenu, trackActions } from '../../../components/trackMenu.js';
import { t } from '../../../utils/strings.js';

/** Меню строки: канон трека + «Играть в очереди экрана» + порядок. */
export function openArtistRowMenu(track, { ids = [], index = 0, onMove = () => {} } = {}) {
  if (!track) return null;
  return openTrackMenu(track, {
    extras: [
      trackActions.playInQueue(track, ids),
      { icon: 'arrowUp', label: t('collections.moveUp'), onClick: () => onMove(index, -1) },
      { icon: 'arrowDown', label: t('collections.moveDown'), onClick: () => onMove(index, 1) },
    ],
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