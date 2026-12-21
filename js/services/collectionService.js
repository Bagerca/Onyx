// js/services/collectionService.js
/* ============================================================
ONYX · Коллекции — ТОНКИЙ ФАСАД (разделение завершено).
Бывший файл на 20 КБ держал шесть обязанностей сразу: CRUD,
обложки/фон, импорт по тегам, производный индекс исполнителей,
сворачивание объединённых групп и ручной порядок треков профиля.
Теперь здесь только реэкспорты публичного контракта 1:1.
Потребители импортируют этот путь как раньше — правки не нужны
(views/collections/*, editor, player, health, settings, file/io).

Карта подмодулей (js/services/collections/):
crud.js         init/CRUD/порядок альбома/replaceTrackId/tracksOf/totals
covers.js       coverUrl/backdropUrl/setCoverFromFile/invalidateCovers
importByTag.js  «Собрать по тегам» (merge-импорт, {created,updated,added})
artistIndex.js  artists/artistByKey + сворачивание merge-групп + normKey
artistOrder.js  loadArtistOrder/hasArtistOrder/setArtistOrder/
                resetArtistOrder/artistTracks/reorderArtist

ИНВАРИАНТЫ:
· зависимости однонаправленные: covers/importByTag/artistOrder →
  crud, artistOrder → artistIndex.normKey; обратных импортов нет,
  циклов не возникает;
· default-объект повторяет состав ключей прежнего файла;
· normKey — внутренний контракт подмодулей, наружу не экспортируется;
· событие 'onyx:artists-changed' слушает artistIndex (сброс индекса),
  вьюхи подписываются сами.
============================================================ */
import {
  init, list, get, create, update, remove, restore,
  addTracks, removeTracks, move, reorder, replaceTrackId, tracksOf, totals,
} from './collections/crud.js';
import { coverUrl, backdropUrl, invalidateCovers, setCoverFromFile } from './collections/covers.js';
import { importByTag } from './collections/importByTag.js';
import { artists, artistByKey } from './collections/artistIndex.js';
import {
  loadArtistOrder, hasArtistOrder, setArtistOrder, resetArtistOrder,
  artistTracks, reorderArtist,
} from './collections/artistOrder.js';

/* Именованные экспорты — полный публичный контракт прежнего файла. */
export {
  init, list, get, create, update, remove, restore,
  addTracks, removeTracks, move, reorder, replaceTrackId, tracksOf, totals,
  coverUrl, backdropUrl, invalidateCovers, setCoverFromFile,
  importByTag,
  artists, artistByKey,
  loadArtistOrder, hasArtistOrder, setArtistOrder, resetArtistOrder,
  artistTracks, reorderArtist,
};

console.log('[Collections] фасад collectionService собран: crud/covers/importByTag/artistIndex/artistOrder');

// TODO: Future Enhancement — «закрепить профиль» → персистентная коллекция
// (новый подмодуль collections/pin.js + реэкспорт здесь; потребители не меняются).
export default {
  init, list, get, create, update, remove, restore, addTracks, removeTracks,
  move, reorder, replaceTrackId, tracksOf, totals, coverUrl, backdropUrl,
  invalidateCovers, setCoverFromFile, importByTag, artists, artistByKey,
  loadArtistOrder, hasArtistOrder, setArtistOrder, resetArtistOrder, artistTracks, reorderArtist,
};