// js/i18n/ru/core.js
/* ============================================================
ONYX · Словарь RU · ЯДРО (сквозные строки всего приложения).
Выделено из монолитного js/i18n/ru.js: файл держал ~570 ключей
всех экранов сразу, и правка одной строки требовала перезаписи
40 КБ. Теперь словарь собран из доменных частей, а этот модуль
владеет тем, что зовётся ОТОВСЮДУ:
· бренд и нижняя навигация (app.*, nav.*);
· плюрали (tracks/albums/profiles) — их читает plural() на всех
  экранах, поэтому они обязаны жить в ядре, а не в домене;
· темы, режимы, плотность, язык (theme.*, density.*, lang.*);
· общие кнопки и состояния (common.*);
· сортировка и поиск (sort.*, search.*) — общие реестры
  utils/sorters.js и components/searchBar.js;
· тосты пайплайна и системные (toast.*) — их шлют сервисы файлов,
  тегов, плеера и настроек;
· маршрут не найден (error.*).
Формат значений НЕ МЕНЯЛСЯ: строки с {плейсхолдерами} и объекты
плюралей перенесены дословно. Модуль чистый: ни DOM, ни Store —
его импортирует и Node (scripts/shaders-build.mjs проверяет ключи).
============================================================ */
export default {
  'app.name': 'Onyx',
  'nav.library': 'Библиотека', 'nav.collections': 'Коллекции', 'nav.player': 'Плеер', 'nav.settings': 'Настройки',

  'tracks': { one: 'трек', few: 'трека', many: 'треков', other: 'трека' },
  'albums': { one: 'альбом', few: 'альбома', many: 'альбомов', other: 'альбома' },
  'profiles': { one: 'профиль', few: 'профиля', many: 'профилей', other: 'профиля' },

  'theme.onyx': 'Onyx Green', 'theme.adaptive': 'Onyx Adaptive', 'theme.dark': 'Тёмная', 'theme.light': 'Светлая', 'theme.system': 'Системная',
  'density.auto': 'Авто', 'density.comfortable': 'Просторно', 'density.compact': 'Компактно',
  'lang.ru': 'Русский',

  'common.cancel': 'Отмена', 'common.save': 'Сохранить', 'common.close': 'Закрыть', 'common.delete': 'Удалить',
  'common.ok': 'Понятно', 'common.play': 'Играть', 'common.pause': 'Пауза', 'common.next': 'Следующий',
  'common.prev': 'Предыдущий', 'common.retry': 'Повторить', 'common.loading': 'Загрузка…', 'common.clear': 'Очистить',

  'sort.title': 'Сортировка',
  'sort.text.asc': 'А → Я', 'sort.text.desc': 'Я → А',
  'sort.dur.asc': 'Короткие сначала', 'sort.dur.desc': 'Длинные сначала',
  'sort.date.asc': 'Старые сначала', 'sort.date.desc': 'Новые сначала',
  'sort.count.asc': 'Меньше сначала', 'sort.count.desc': 'Больше сначала',
  'sort.issues.asc': 'Меньше проблем', 'sort.issues.desc': 'Больше проблем',
  'sort.shuffle': 'Вперемешку', 'sort.shuffle.again': 'Ещё раз',

  'search.all': 'Показать все результаты ({n})', 'search.none': 'Ничего не найдено',
  'search.clear': 'Сбросить поиск', 'search.submit': 'Искать',

  'toast.folderPicked': 'Папка «{name}»: найдено {n} файлов', 'toast.scanEmpty': 'В папке не найдено аудиофайлов',
  'toast.scanCap': 'Достигнут лимит 5000 файлов — просканирована часть папки', 'toast.tagsDone': 'Теги прочитаны: {n}',
  'toast.scanSkipped': 'Не прочитано файлов: {n}. Причина — в консоли: __ONYX_SCAN__.report()',
  'toast.nativeMissing': 'Нативный доступ к файлам появится в APK-сборке',
  'toast.queueAdded': 'Добавлено в очередь', 'toast.queueNext': 'Будет играть следующим',
  'toast.offline': 'Нет сети — внешние обложки могут не загрузиться',
  'toast.savedOverwrite': 'Оригинал перезаписан без потери качества', 'toast.savedCopy': 'Новый файл сохранён',
  'toast.savedCopyFallback': 'Перезапись недоступна — сохранено копией', 'toast.coverSkipped': 'Теги записаны, обложку встроить не удалось',
  'toast.saveFail': 'Не удалось сохранить теги', 'toast.tooLarge': 'Файл слишком большой для обработки', 'toast.undo': 'Отменить',
  'toast.exitHint': 'Нажмите «Назад» ещё раз, чтобы выйти',
  'toast.renameUnsupported': 'Теги сохранены. Переименование недоступно для этого источника — сохраните копию с новым именем',
  'toast.renameFail': 'Теги сохранены, но переименовать файл не удалось',

  'error.notFound': 'Страница не найдена', 'error.notFoundText': 'Такого маршрута нет.', 'error.home': 'На главную',
};