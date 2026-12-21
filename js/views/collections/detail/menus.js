// js/views/collections/detail/menus.js
/* ============================================================
ONYX · Деталь альбома: меню строки и меню шапки.
Выделено из detailView (партия B) по образцу artist/menus.js.
Здесь только СОСТАВ пунктов и их формулировки/иконки — состояние
экрана (порядок, удаление с Undo, навигация) остаётся в
оркестраторе и приходит хуками.
ВАЖНО: состав меню строки сохранён ДОСЛОВНО (4 пункта) и НЕ
«апгрейдится» до канонического openTrackMenu — это изменило бы
UX экрана. Порядок и danger-флаги прежние.
Контракт:
openDetailRowMenu(track, {ids, index, onMove, onRemove})
openDetailHeaderMenu(col, {onEdit, onDelete})
============================================================ */
import { sheetMenu } from '../../../components/modal.js';
import { trackActions } from '../../../components/trackMenu.js';
import { t } from '../../../utils/strings.js';

/** Меню строки: играть в очереди экрана + порядок + убрать. */
export function openDetailRowMenu(track, {
  ids = [],
  index = 0,
  onMove = () => {},
  onRemove = () => {},
} = {}) {
  if (!track) return null;
  return sheetMenu({
    title: track.title,
    items: [
      trackActions.playInQueue(track, ids),
      { icon: 'arrowUp', label: t('collections.moveUp'), onClick: () => onMove(index, -1) },
      { icon: 'arrowDown', label: t('collections.moveDown'), onClick: () => onMove(index, 1) },
      { icon: 'trash', label: t('collections.removeTrack'), danger: true, onClick: () => onRemove(track) },
    ],
  });
}

/** Меню шапки: редактировать / удалить коллекцию. */
export function openDetailHeaderMenu(col, {
  onEdit = () => {},
  onDelete = () => {},
} = {}) {
  if (!col) return null;
  return sheetMenu({
    title: col.name,
    items: [
      { icon: 'edit', label: t('collections.edit'), onClick: onEdit },
      { icon: 'trash', label: t('collections.delete'), danger: true, onClick: onDelete },
    ],
  });
}

export default { openDetailRowMenu, openDetailHeaderMenu };