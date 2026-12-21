// js/views/editor/saveToasts.js
/* ============================================================
ONYX · Сообщения сохранения редактора.
Выделено из editorView.js: карта отказов failMessage и ветвление
warning → тост больше не живут внутри doSave.
Формулировки, типы тостов и длительности прежние ДОСЛОВНО;
порядок вызова тоже: сначала предупреждение (обложка/копия/
переименование), затем итоговый успешный тост.
Модуль ничего не знает про Store, форму и пайплайн — только
причина/предупреждение на входе, тост на выходе.
============================================================ */
import { toast } from '../../components/modal.js';

/** Причина отказа → понятное сообщение (консоль несёт детали). */
export function failMessage(reason) {
  switch (reason) {
    case 'trackRequired': return 'Трек не выбран. Откройте редактор из библиотеки.';
    case 'ffmpegAssetsMissing': return 'Движок FFmpeg не установлен. Выполните: npm run vendor, затем пересоберите веб (npm run build:web).';
    case 'ffmpegLoadTimeout':
    case 'ffmpegLoadFailed':
    case 'ffmpegClassMissing': return 'Движок обработки не загрузился. Перезапустите приложение и попробуйте снова.';
    case 'ffmpegCrash':
    case 'ffmpegExecTimeout':
    case 'ffmpegExit': return 'Движок обработки не смог записать теги в этот файл.';
    case 'tooLarge': return 'Файл слишком большой для обработки.';
    case 'readFailed':
    case 'readEmpty':
    case 'needRescan': return 'Файл недоступен. Пересканируйте папку в настройках.';
    case 'coverDecode': return 'Не удалось прочитать выбранное изображение.';
    case 'coverEmbed': return 'Не удалось встроить обложку в этот формат.';
    case 'writeEmpty':
    case 'writeSuspicious': return 'Результат обработки повреждён — оригинал НЕ изменён. Подробности в консоли.';
    default: return 'Не удалось сохранить изменения. Подробности в консоли.';
  }
}

/** Частичный успех: файл записан, но что-то пошло не по плану. */
export function notifyWarning(warning) {
  if (warning === 'coverUnsupported' || warning === 'coverVerify') {
    toast('Обложка не встроена в этот формат', 'warning');
  } else if (warning === 'savedCopyFallback') {
    toast('Перезапись недоступна — сохранена копия', 'warning');
  } else if (warning === 'renameUnsupported' || warning === 'renameFail') {
    toast('Файл сохранён, но переименовать не удалось', 'warning');
  }
}

export function notifySaved(mode) {
  toast(mode === 'overwrite' ? 'Оригинал перезаписан без потери качества' : 'Копия сохранена', 'success');
}

export function notifyCancelled() {
  toast('Сохранение отменено', 'info');
}

export function notifyFail(reason) {
  toast(failMessage(reason), 'error', 4200);
}

export default { failMessage, notifyWarning, notifySaved, notifyCancelled, notifyFail };