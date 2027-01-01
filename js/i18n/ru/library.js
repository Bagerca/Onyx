// js/i18n/ru/library.js
/* ============================================================
ONYX · Словарь RU · БИБЛИОТЕКА (#/library).
Шапка и поиск, шторка сортировки, баннер обхода папки и чтения
тегов, пустые состояния (маяк ожидания / нет результатов /
ошибка доступа), подписи неизвестных тегов.
Потребители: views/libraryView.js, utils/sorters.js (пункты
trackSortOptions), components/emptyState.
Значения перенесены из монолитного ru.js ДОСЛОВНО.
============================================================ */
export default {
  'library.title': 'Библиотека', 'library.hint': 'Все треки',
  'library.search': 'Поиск: название, исполнитель…', 'library.sort': 'Сортировка',
  'library.sort.title': 'По названию', 'library.sort.artist': 'По исполнителю', 'library.sort.album': 'По альбому',
  'library.sort.duration': 'По длительности', 'library.sort.added': 'По дате добавления',
  'library.empty.title': 'Здесь будет ваша музыка',
  'library.empty.text': 'Выберите папку с аудиофайлами — Onyx просканирует её, прочитает теги и соберёт библиотеку.',
  'library.empty.pick': 'Выбрать папку',
  'library.pick': 'Сменить папку', 'library.rescan': 'Пересканировать',
  'library.scan.walking': 'Поиск файлов в папке',
  'library.scan.foundCount': '{n} найдено',
  'library.scan.scanning': 'Сканирование файлов', 'library.scan.reading': 'Чтение тегов',
  'library.noResults': 'Ничего не найдено', 'library.noResultsText': 'Попробуйте изменить запрос или фильтры.',
  'library.unknownArtist': 'Неизвестный исполнитель', 'library.unknownAlbum': 'Неизвестный альбом',
  'library.group.back': 'Назад к списку', 'library.error.title': 'Не удалось прочитать папку',
};