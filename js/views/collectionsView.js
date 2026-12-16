// js/views/collectionsView.js
/* ============================================================
ONYX · Фасад коллекций (обратная совместимость импорта).
Реализация разбита по ответственности:
collections/shared.js      общее: авторы, годы, запуск
collections/listView.js    список альбомов/исполнителей + импорт
collections/detailView.js  деталь альбома: герой, треки, reorder
collections/artistView.js  профиль исполнителя (производный)
collections/picker.js      модалка добавления треков
collections/index.js       выбор экран/профиль по маршруту
app.js продолжает импортировать этот путь — менять его не нужно.
============================================================ */
export { mount, mountArtist } from './collections/index.js';
export { default } from './collections/index.js';