// js/i18n/ru/collections.js
/* ============================================================
ONYX · Словарь RU · КОЛЛЕКЦИИ-АЛЬБОМЫ (#/collections, #/collections/:id).
Список и режимы, форма создания/редактирования, пикер треков,
импорт по тегам, порядок строк и удаление, пустые состояния.
Профили исполнителей живут в соседнем artists.js — это отдельный
домен со своей моделью (производные группы и объединения).
Значения перенесены из монолитного ru.js ДОСЛОВНО.
============================================================ */
export default {
  'collections.title': 'Коллекции', 'collections.subtitle': 'Ваши альбомы и подборки — треки, собранные вручную или по тегам',
  'collections.detail': 'Коллекция', 'collections.variousArtists': 'Разные исполнители',
  'collections.mode.albums': 'Альбомы', 'collections.mode.artists': 'Исполнители',
  'collections.search': 'Поиск коллекций…', 'collections.create': 'Создать коллекцию', 'collections.createNew': 'Создать новую коллекцию…',
  'collections.edit': 'Редактировать коллекцию', 'collections.open': 'Открыть', 'collections.delete': 'Удалить коллекцию',
  'collections.deleteConfirm': 'Удалить «{name}»? Треки останутся в библиотеке.',
  'collections.name': 'Название', 'collections.namePh': 'Например: OST Cyberpunk, Каверы',
  'collections.desc': 'Описание', 'collections.descPh': 'Необязательно', 'collections.cover': 'Обложка',
  'collections.needName': 'Введите название', 'collections.created': 'Коллекция создана', 'collections.updated': 'Коллекция обновлена',
  'collections.deleted': 'Коллекция удалена', 'collections.addTo': 'В коллекцию',
  'collections.added': 'Добавлено {n} в «{name}»', 'collections.addTracks': 'Добавить треки',
  'collections.addSelected': 'Добавить выбранные', 'collections.selectAll': 'Выбрать все',
  'collections.selected': 'Выбрано: {n}', 'collections.nothingSelected': 'Ничего не выбрано',
  'collections.emptyTitle': 'Соберите свои альбомы', 'collections.emptyText': 'Создайте коллекцию вручную или соберите автоматически по тегам альбомов и исполнителей.',
  'collections.emptyTracks': 'Пока пусто', 'collections.emptyTracksText': 'Добавьте треки из библиотеки — кнопка «Добавить треки».',
  'collections.emptyPlay': 'В коллекции нет треков', 'collections.play': 'Слушать', 'collections.shuffle': 'Вперемешку',
  'collections.removeTrack': 'Убрать из коллекции', 'collections.trackRemoved': 'Трек убран из коллекции',
  'collections.moveUp': 'Выше', 'collections.moveDown': 'Ниже', 'collections.dragHint': 'Перетащите для порядка',
  'collections.import': 'Собрать по тегам', 'collections.importMin': 'Минимум треков',
  'collections.importHint': 'Создаёт альбомы из тегов и дополняет уже существующие новыми треками. Порядок и ручные правки сохраняются, пустые теги пропускаются.',
  'collections.importRun': 'Собрать', 'collections.imported': 'Создано коллекций: {n}',
  'collections.importMerged': 'Дополнено коллекций: {n} (+{added} треков)',
  'collections.importNone': 'Новых треков для коллекций не найдено',
  'collections.notFound': 'Коллекция не найдена',
  'collections.sort.created': 'По дате создания', 'collections.sort.name': 'По названию', 'collections.sort.tracks': 'По количеству треков',
};