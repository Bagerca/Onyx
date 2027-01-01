// js/i18n/ru/player.js
/* ============================================================
ONYX · Словарь RU · ПЛЕЕР И ОЧЕРЕДЬ (#/player, #/track/:id).
Экран «Сейчас играет» (шапка, транспорт, громкость, пустое
состояние, «найти играющий трек») и шторка очереди: только ручные
добавления, массовый выбор, продолжение источника.
Потребители: views/player/* (screenTemplate, transport, info,
actions, queueSheet), components/miniPlayer, components/player.
Значения перенесены из монолитного ru.js ДОСЛОВНО.
============================================================ */
export default {
  'player.nowPlaying': 'Сейчас играет', 'player.dismissHint': 'Смахните, чтобы выключить', 'player.dismissed': 'Трек выключен, панель убрана',
  'player.empty.title': 'Ничего не играет', 'player.empty.text': 'Выберите трек в библиотеке, чтобы начать воспроизведение.',
  'player.empty.cta': 'В библиотеку',
  'player.queue': 'Очередь', 'player.queueEmpty': 'Очередь пуста',
  'player.seek': 'Перемотка', 'player.shuffle': 'Перемешивание', 'player.repeat': 'Повтор',
  'player.repeat.off': 'Повтор выключен', 'player.repeat.all': 'Повтор списка', 'player.repeat.one': 'Повтор трека',
  'player.shuffle.on': 'Перемешивание включено', 'player.shuffle.off': 'Перемешивание выключено',
  'player.volume': 'Громкость', 'player.mute': 'Без звука',
  'player.loadError': 'Не удалось воспроизвести файл', 'player.needRescan': 'Папка недоступна — пересканируйте библиотеку',
  'player.editTags': 'Теги', 'player.trim': 'Обрезать', 'player.equalizer': 'Эквалайзер',
  'player.settings': 'Настройки трека',
  'player.locate': 'Найти играющий трек в списке',
  'player.locateFallback': 'Трека нет в этом плейлисте — открыл библиотеку',
  'player.locateNotFound': 'Играющий трек не найден в библиотеке',
  'player.locateNoTrack': 'Сначала включите трек',
  'player.locateSearchCleared': 'Поиск сброшен, чтобы показать играющий трек',

  'queue.empty.title': 'Очередь пуста',
  'queue.empty.text': 'Нажмите «Добавить треки» и отметьте нужные квадратами — или «В очередь» в меню трека.',
  'queue.playNow': 'Играть сейчас',
  'queue.remove': 'Убрать из очереди',
  'queue.removed': 'Трек убран из очереди',
  'queue.up': 'Выше', 'queue.down': 'Ниже',
  'queue.drag': 'Перетащить: порядок очереди',
  'queue.clear': 'Очистить очередь',
  'queue.cleared': 'Очередь очищена',
  'queue.added': 'Добавлено в очередь',
  'queue.already': 'Трек уже в очереди',
  'queue.started': 'Трек запущен',
  'queue.next': 'Далее:',
  'queue.nextNone': 'После очереди воспроизведение остановится',
  'queue.from': 'из «{name}»',
  'queue.pick.add': 'Добавить треки',
  'queue.pick.confirm': 'Добавить в очередь',
  'queue.pick.count': 'Выбрано: {n}',
  'queue.pick.added': 'Добавлено в очередь: {n}',
  'queue.pick.bar': 'Выбор треков для очереди',
  'queue.source.library': 'Библиотека',
  'queue.source.list': 'Текущий список',
};