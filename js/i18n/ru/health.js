// js/i18n/ru/health.js
/* ============================================================
ONYX · Словарь RU · НАСТРОЙКА ТРЕКОВ (#/health).
Дашборд полноты метаданных, чипы-фильтры по проблемам, бейджи,
заполнение названий из имён файлов и массовая нормализация имён
(план → подтверждение → прогресс → отчёт).
Потребители: views/health/* (dom, dashboard, normalizeFlow),
settings/sections/librarySection (пилюля проблем).
Значения перенесены из монолитного ru.js ДОСЛОВНО.
============================================================ */
export default {
  'health.title': 'Настройка треков', 'health.subtitle': 'Состояние метаданных каждой песни',
  'health.total': 'всего', 'health.complete': 'заполнено', 'health.withIssues': 'с проблемами',
  'health.filter.issues': 'С проблемами', 'health.filter.all': 'Все', 'health.filter.complete': 'Заполненные',
  'health.issue.title': 'нет названия', 'health.issue.artist': 'нет автора', 'health.issue.album': 'нет альбома',
  'health.issue.cover': 'нет обложки', 'health.issue.genre': 'нет жанра',
  'health.allGood': 'всё заполнено', 'health.fix': 'Исправить',
  'health.fixTitles': 'Заполнить названия из имён файлов', 'health.titlesFixed': 'Названий заполнено: {n}', 'health.titlesOk': 'Пустых названий нет',
  'health.nothingTitle': 'Здесь чисто', 'health.nothingText': 'По выбранному фильтру проблем не найдено.',
  'health.sort.issues': 'По проблемам', 'health.sort.title': 'По названию', 'health.sort.artist': 'По исполнителю',
  'health.pill': '{n} с проблемами', 'health.pillOk': 'всё ок',
  'health.normalizeNames': 'Нормализовать имена',
  'health.normalizeTitle': 'Нормализовать имена файлов?',
  'health.normalizeConfirm': 'Будет переименовано файлов: {n}. Пропущено (занято/дубли): {k}. Уже в каноне: {s}. Формат — «Исполнитель — Название.ext».',
  'health.normalizeRun': 'Переименовать',
  'health.normalizeProgress': 'Переименование файлов',
  'health.normalizeDone': 'Переименовано: {n}',
  'health.normalizeSkipped': 'пропущено: {n}',
  'health.normalizeFailed': 'ошибок: {n}',
  'health.normalizeNone': 'Все имена уже в каноне',
  'health.normalizeCancelled': 'Отменено. Переименовано: {n}',
  'health.normalizeFail': 'Не удалось переименовать файлы',
};