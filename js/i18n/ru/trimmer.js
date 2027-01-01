// js/i18n/ru/trimmer.js
/* ============================================================
ONYX · Словарь RU · ОБРЕЗКА АУДИО (#/trim/:id).
Волна и границы, шаг и точный сдвиг, превью (начало / конец /
целиком), формат и способ сохранения, подтверждение перезаписи,
прогресс, отмена и перенос обложки/тегов в результат.
Потребители: views/trimmer/* (dom, region, preview, saveFlow).
Значения перенесены из монолитного ru.js ДОСЛОВНО.
============================================================ */
export default {
  'trimmer.title': 'Обрезка аудио', 'trimmer.notFound': 'Трек не найден',
  'trimmer.waveform': 'Волна и выделение', 'trimmer.start': 'Начало', 'trimmer.end': 'Конец',
  'trimmer.fragment': 'Фрагмент',
  'trimmer.preview': 'Прослушать фрагмент', 'trimmer.export': 'Экспорт', 'trimmer.format': 'Формат',
  'trimmer.formatSource': 'Как в оригинале', 'trimmer.processing': 'Обрезка…', 'trimmer.trim': 'Обрезать',
  'trimmer.result': 'Результат', 'trimmer.download': 'Скачать / поделиться',
  'trimmer.done': 'Фрагмент готов', 'trimmer.fallbackWav': 'FFmpeg недоступен — сохранено как WAV',
  'trimmer.cancelled': 'Обрезка отменена', 'trimmer.fail': 'Не удалось обрезать аудио',
  'trimmer.tooShort': 'Выделите фрагмент длиннее 0.05 с', 'trimmer.waveFail': 'Не удалось загрузить волну',
  'trimmer.preview.play': 'Прослушать', 'trimmer.preview.stop': 'Стоп',
  'trimmer.preview.start': 'Начало', 'trimmer.preview.tail': 'Конец', 'trimmer.preview.full': 'Целиком',
  'trimmer.preview.len': 'Длина отрывка',
  'trimmer.preview.hintStart': 'Первые {n} фрагмента — слышно, как он начинается.',
  'trimmer.preview.hintTail': 'Последние {n} фрагмента — слышно, как обрезка обрывается.',
  'trimmer.preview.hintFull': 'Весь выделенный фрагмент целиком.',
  'trimmer.seconds': '{n} с',
  'trimmer.step': 'Шаг', 'trimmer.nudge.back': 'сдвинуть назад на {n}', 'trimmer.nudge.fwd': 'сдвинуть вперёд на {n}',
  'trimmer.saveMode': 'Способ сохранения',
  'trimmer.mode.overwrite': 'Перезаписать', 'trimmer.mode.overwriteDesc': 'исходный файл',
  'trimmer.mode.copy': 'Новый файл', 'trimmer.mode.copyDesc': 'оригинал не тронут',
  'trimmer.trimOverwrite': 'Обрезать и перезаписать', 'trimmer.trimCopy': 'Обрезать и сохранить',
  'trimmer.confirmOverwriteTitle': 'Перезаписать оригинал?',
  'trimmer.confirmOverwriteText': 'Аудио вне выделенного фрагмента будет потеряно безвозвратно. Обложка и теги исходника будут перенесены в результат.',
  'trimmer.overwritten': 'Оригинал перезаписан', 'trimmer.savedCopy': 'Копия сохранена',
  'trimmer.metaSkipped': 'Обложка/теги не перенесены', 'trimmer.stage.commit': 'Сохранение файла…',
  'trimmer.extCopyFallback': 'Формат изменён — сохранено новым файлом, оригинал не тронут',
};