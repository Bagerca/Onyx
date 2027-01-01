// js/i18n/ru/artists.js
/* ============================================================
ONYX · Словарь RU · ПРОФИЛИ ИСПОЛНИТЕЛЕЙ (#/artists/:key).
Роли и счётчики, аватары из папки музыки (копирование ожидаемого
имени файла), шторка «Аватары профилей», объединение и
разъединение профилей, алиасы и переносимый сайдкар.
Потребители: views/collections/artist/*, mergeDialog, cardMenus,
services/artistMergeService (тост об отсутствии записи в папку).
Значения перенесены из монолитного ru.js ДОСЛОВНО.
============================================================ */
export default {
  'artists.label': 'Исполнитель',
  'artists.roles': '{main} как автор · {feat} в фитах',
  'artists.emptyTitle': 'Здесь появятся исполнители',
  'artists.emptyText': 'Профили собираются из тегов авторов и фитов автоматически — треки артиста видны, будь он автором или участником записи.',
  'artists.notFound': 'Исполнитель не найден',
  'artists.sort.albums': 'По числу альбомов',
  'artists.copyHintFile': 'Аватар не найден — нажмите, чтобы скопировать имя файла: {name}',
  'artists.fileCopied': 'Скопировано: {name}. Положите картинку с этим именем в папку музыки и пересканируйте библиотеку.',
  'artists.copyFail': 'Не удалось скопировать имя файла',
  'artists.avatarFromFile': 'Аватар из файла {name}',
  'artists.avatarsTitle': 'Аватары профилей',
  'artists.avatarsHint': 'Аватары участников объединения',
  'artists.avatarsManage': 'Аватары профилей…',
  'artists.avatarsHas': '{name} — аватар есть',
  'artists.avatarsAdd': '{name} — скопировать имя файла',
  'artists.avatarsRescanFail': 'Пересканирование не удалось',
  'artists.merge': 'Объединить профили…',
  'artists.mergeMore': 'Объединить ещё…',
  'artists.mergeWith': 'Объединить с…',
  'artists.mergeTitle': 'Объединение профилей',
  'artists.mergeHint': 'Треки выбранных профилей будут показаны вместе. Теги файлов не меняются. Объединение хранится в файле onyx-artists.json в папке музыки и переносится вместе с ней.',
  'artists.mergeBase': 'Текущий профиль: {name}',
  'artists.mergeSearch': 'Поиск исполнителя…',
  'artists.mergeSelected': 'Выбрано: {n}',
  'artists.mergeName': 'Отображаемое имя',
  'artists.mergeConfirm': 'Объединить',
  'artists.mergeNone': 'Выберите хотя бы один профиль',
  'artists.mergeNoCandidates': 'Нет других исполнителей для объединения',
  'artists.mergeDone': 'Профили объединены: {name}',
  'artists.mergeFail': 'Не удалось объединить профили',
  'artists.unmerge': 'Разъединить профили',
  'artists.unmergeTitle': 'Разъединить профили?',
  'artists.unmergeText': '«{name}» снова станет отдельными профилями ({names}). Треки и теги не меняются.',
  'artists.unmergeDone': 'Профили разъединены',
  'artists.unmergeFail': 'Не удалось разъединить профили',
  'artists.aliases': 'также известен как: {names}',
  'artists.mergedLabel': 'Объединённый профиль',
  'artists.fileWarn': 'Объединения профилей сохранены только на этом устройстве: нет доступа к записи в папку музыки.',
};