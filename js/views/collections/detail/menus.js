// js/views/collections/detail/menus.js
/* ============================================================
ONYX · Деталь альбома: меню строки и меню шапки.
ИЗМЕНЕНО (УНИФИКАЦИЯ): меню строки больше НЕ собирает sheetMenu
с нуля — это тонкая обвязка ЕДИНОГО openTrackMenu с
модификаторами: reorder (Выше/Ниже, гаснут на краях списка) и
remove («Убрать из коллекции», danger). Базовые пункты теперь
общие с библиотекой и профилем (В очередь · Подробнее);
«Играть» убран — тап по строке и так запускает трек.
Сигнатура openDetailRowMenu сохранена (ids/index/onMove/
onRemove) + аддитивный source для продолжения очереди.
Меню шапки не менялось.
============================================================ */
import { sheetMenu } from '../../../components/modal.js';
import { openTrackMenu } from '../../../components/trackMenu.js';
import { t } from '../../../utils/strings.js';

/** Меню строки: единый билдер + порядок + убрать из коллекции. */
export function openDetailRowMenu(track, {
  ids = [],
  index = 0,
  onMove = () => {},
  onRemove = () => {},
  source = null,
} = {}) {
  if (!track) return null;
  return openTrackMenu(track, {
    source,
    reorder: { index, count: ids.length, onMove },
    remove: { label: t('collections.removeTrack'), onRemove },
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