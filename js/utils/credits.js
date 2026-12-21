// js/utils/credits.js
/* ============================================================
ONYX · Авторство — ТОНКИЙ ФАСАД (рефакторинг, партия E).
Бывший файл держал три обязанности сразу: разбор legacy-строк,
рендер строки для UI и индекс подсказок редактора. Теперь здесь
только реэкспорты публичного контракта 1:1.
Карта подмодулей (js/utils/credits/):
parse.js   splitNames / splitAlbums / parseArtistString /
           parseCredits / composeArtist / composeAlbums / artistKey
           (чистый, ничего не импортирует)
render.js  creditsText / creditsHtml (esc + t + parse)
index.js   buildLibraryIndex / suggestFromIndex / collabsFromIndex
ИНВАРИАНТЫ:
· зависимости однонаправленные: render/index → parse; parse чист;
  обратных импортов нет, циклов не возникает;
· правило разбора ОДНО (parse.js): фиксы скобки-обёртки и ложного
  маркера «ft» внутри имени сохранены дословно;
· приоритет живой строки artist над сохранённым массивом — тоже
  в parse.js (само-лечение старых библиотек без миграции);
· классы разметки (.credits/.credit-*) не менялись;
· default-объект повторяет состав ключей прежнего файла.
Потребители импортируют этот путь как раньше — правки не нужны
(trackCard, trackMenu, miniPlayer, libraryView, player/info,
editor/*, collections/*, tagReader, trackFileName, artistMerge).
============================================================ */
import {
  splitNames, splitAlbums, parseArtistString, parseCredits,
  composeArtist, composeAlbums, artistKey,
} from './credits/parse.js';
import { creditsText, creditsHtml } from './credits/render.js';
import { buildLibraryIndex, suggestFromIndex, collabsFromIndex } from './credits/index.js';

/* Именованные экспорты — полный публичный контракт прежнего файла. */
export {
  splitNames, splitAlbums, parseArtistString, parseCredits,
  composeArtist, composeAlbums, artistKey,
  creditsText, creditsHtml,
  buildLibraryIndex, suggestFromIndex, collabsFromIndex,
};

console.log('[Credits] фасад собран: parse/render/index');

// TODO: Future Enhancement — нормализация имён по внешнему справочнику
// артистов поверх того же parse.js (правило разбора останется одним).
export default {
  splitNames, splitAlbums, parseArtistString, parseCredits, composeArtist, composeAlbums,
  creditsHtml, creditsText, artistKey, buildLibraryIndex, suggestFromIndex, collabsFromIndex,
};