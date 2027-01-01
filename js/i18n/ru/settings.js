// js/i18n/ru/settings.js
/* ============================================================
ONYX · Словарь RU · НАСТРОЙКИ (#/settings) и инспектор иконок.
Все секции экрана: библиотека, воспроизведение, анализ громкости,
оформление и язык, цвета треков, хранилище и сайдкары,
объединённые профили, о приложении; плюс подписи инспектора
реестра иконок (icons.*).

ИЗМЕНЕНО (уровни B+C нормализации):
· normalizeHint переписан: метрика — LUFS по всему треку, тихие
  поднимаются до предела по пикам ( прежний текст «не усиливаем
  выше 100%» больше не соответствует поведению);
· normalizeDetail переведён на LUFS и получил пик (dBTP);
· добавлены normalizeLimited и блок settings.loudness* — карточка
  массового анализа: покрытие, подтверждение, прогресс, отмена,
  итог тремя числами и предупреждение о стоимости анализа.
============================================================ */
export default {
  'settings.title': 'Настройки',
  'settings.subtitle': 'Оформление, воспроизведение, хранилище',
  'settings.library': 'Библиотека', 'settings.source': 'Источник', 'settings.noSource': 'Папка не выбрана',
  'settings.pickFolder': 'Выбрать папку', 'settings.rescan': 'Пересканировать',
  'settings.tracksHealth': 'Проверка метаданных', 'settings.tracksHealthDesc': 'Обложки, авторы, названия, альбомы',
  'settings.openHealth': 'Открыть настройку треков',
  'settings.appearance': 'Оформление и язык', 'settings.theme': 'Тема', 'settings.mode': 'Режим',
  'settings.density': 'Размер элементов', 'settings.densityDesc': 'Авто подстраивается под экран; компактно помещает больше',
  'settings.language': 'Язык', 'settings.languageDesc': 'Новые языки подключаются одним файлом-словарём',
  'settings.trackColors': 'Цвета треков',
  'settings.trackColorsStat': 'Окрашено треков',
  'settings.trackColorsDesc': 'Авто из обложки и ручные цвета для адаптивной темы',
  'settings.trackColorsStatDesc': '{auto} авто · {manual} ручных',
  'settings.trackColorsRun': 'Подобрать цвета',
  'settings.trackColorsProgress': 'Подбор цветов…',
  'settings.trackColorsHint': 'Цвета сохраняются в onyx-colors.json рядом с музыкой. Ручные цвета не перезаписываются; треки без обложки пропускаются.',
  'settings.trackColorsEmpty': 'В библиотеке нет треков',
  'settings.trackColorsConfirmTitle': 'Подобрать цвета автоматически?',
  'settings.trackColorsConfirm': 'Будет обработано треков: {n}. Ручные цвета сохранятся, треки без обложки будут пропущены.',
  'settings.trackColorsFail': 'Не удалось подобрать цвета',
  'settings.trackColorsCancelled': 'Подбор отменён. Окрашено: {n}',
  'settings.trackColorsDone': 'Окрашено: {n}',
  'settings.trackColorsSkipped': 'пропущено: {n}',
  'settings.trackColorsKept': 'ручных сохранено: {n}',
  'settings.icons': 'Иконки', 'settings.iconsOpen': 'Проверка иконок',
  'settings.iconsDesc': 'Все иконки приложения с копированием имени файла',
  'settings.iconsHint': 'Инспектор показывает реестр иконок: тап по плитке копирует имя файла (например play.svg) — удобно для замены иконок в icons/.',
  'settings.playback': 'Воспроизведение', 'settings.volume': 'Громкость',
  'settings.normalize': 'Постоянная громкость', 'settings.normalizeDesc': 'Выравнивает громкость треков до одного уровня',
  'settings.normalizeTarget': 'Целевой уровень',
  'settings.normalizeHint': 'Громкость измеряется по всему треку (LUFS). Громкие приглушаются, тихие поднимаются настолько, насколько позволяют их пики — без перегруза.',
  'settings.normalize.quiet': 'Тихо', 'settings.normalize.normal': 'Стандарт', 'settings.normalize.loud': 'Громко',

  /* --- Ридаут применённого выравнивания --- */
  'settings.normalizeNow': 'Выравнивание сейчас',
  'settings.normalizeNowDesc': 'Применяется к играющему треку',
  'settings.normalizeNoTrack': 'нет трека',
  'settings.normalizeMeasuring': 'измеряется…',
  'settings.normalizeUnknown': 'не измерено',
  'settings.normalizeFlat': 'без изменений',
  'settings.normalizeDetail': '{level} LUFS · цель {target} LUFS · пик {peak} dBTP',
  'settings.normalizePending': 'Уровень ещё не измерен — трек играет на своей громкости',
  'settings.normalizeLimited': 'подъём ограничен пиками',

  /* --- Массовый анализ громкости --- */
  'settings.loudness': 'Анализ громкости',
  'settings.loudnessCoverage': 'Проанализировано',
  'settings.loudnessCoverageDesc': 'Треков с измеренным уровнем',
  'settings.loudnessRun': 'Проанализировать громкость',
  'settings.loudnessProgress': 'Анализ громкости…',
  'settings.loudnessHint': 'Анализ читает каждый файл целиком и считает воспринимаемую громкость. Это долго и расходует батарею — лучше запускать на зарядке. Результат сохраняется и переживает перезапуск; без него треки измеряются по одному при воспроизведении.',
  'settings.loudnessEmpty': 'В библиотеке нет треков',
  'settings.loudnessConfirmTitle': 'Проанализировать громкость?',
  'settings.loudnessConfirm': 'Будет прочитано целиком треков: {n}. Уже измеренные пропускаются. Анализ можно отменить в любой момент.',
  'settings.loudnessDone': 'Измерено: {n}',
  'settings.loudnessFresh': 'уже измерено: {n}',
  'settings.loudnessFailed': 'не удалось: {n}',
  'settings.loudnessCancelled': 'Анализ отменён. Измерено: {n}',
  'settings.loudnessFail': 'Не удалось проанализировать громкость',

  'settings.resume': 'Продолжать с последнего места', 'settings.resumeDesc': 'Восстанавливать трек и позицию при запуске',
  'settings.keepQueue': 'Сохранять очередь', 'settings.keepQueueDesc': 'Очередь переживёт перезапуск приложения',
  'settings.storage': 'Хранилище', 'settings.tracks': 'Треков в индексе', 'settings.covers': 'Обложек в кэше', 'settings.collections': 'Коллекций',
  'settings.artistMerges': 'Объединённые профили',
  'settings.artistMergesDesc': 'Группы имён хранятся в {file} в папке музыки',
  'settings.artistMergesLocal': 'Только на этом устройстве: папка музыки недоступна для записи',
  'settings.sidecarHint': 'Сброс библиотеки удаляет индекс, обложки и коллекции. Файлы onyx-colors.json и onyx-artists.json в папке музыки остаются — следующий скан той же папки вернёт цвета и объединения.',
  'settings.clearCovers': 'Очистить кэш обложек', 'settings.resetLibrary': 'Сбросить библиотеку',
  'settings.resetConfirm': 'Удалить индекс библиотеки, коллекции и кэш? Аудиофайлы и JSON-настройки в папке музыки не затрагиваются.',
  'settings.coversCleared': 'Кэш обложек очищен', 'settings.libraryReset': 'Библиотека сброшена',
  'settings.about': 'О приложении', 'settings.aboutText': 'Локальный плеер, редактор тегов и обрезка аудио. HTML5 + Capacitor.',
  'settings.version': 'Версия',

  'icons.title': 'Проверка иконок', 'icons.search': 'Поиск иконки…',
  'icons.count': '{shown} из {total}', 'icons.copied': 'Скопировано: {name}',
  'icons.copyFail': 'Не удалось скопировать имя файла',
  'icons.copyHint': 'Скопировать имя файла {name}',
  'icons.empty': 'Ничего не найдено',
  'icons.hint': 'Тап по иконке копирует имя её файла в папке icons/.',
};