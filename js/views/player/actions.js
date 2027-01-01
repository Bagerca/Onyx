// js/views/player/actions.js
/* ============================================================
ONYX · Действия экрана «Сейчас играет» — меню настроек трека.
ИЗМЕНЕНО (ПЕРЕСБОРКА ПЛЕЕРА): нижние чипы «Теги»/«Обрезать»
убраны из разметки; вместо них в шапке рядом с очередью живёт
кнопка настроек (data-settings). Тап открывает ОБЩУЮ шторку
sheetMenu с пунктами «Редактировать теги» / «Обрезать аудио».
Пункты НЕ дублируются: их собирают готовые фабрики
trackActions.editTags / trackActions.trim (components/trackMenu.js)
— тот же единый источник, что у меню трека в библиотеке; маршруты
канонические (#/editor/:id, #/trim/:id). Шторка — обычный <dialog>:
системная кнопка Back закрывает её штатно (backButtonService).
Контракт createActions(refs, getTrack) сохранён: playerView зовёт
его как раньше, внутри читается refs.settings (карта — refs.js).
============================================================ */
import { sheetMenu, toast } from '../../components/modal.js';
import { trackActions } from '../../components/trackMenu.js';
import { t } from '../../utils/strings.js';

export function createActions(refs, getTrack) {
  const btn = refs && refs.settings;
  if (!btn) {
    console.warn('[PlayerActions] кнопка настроек не найдена — меню не подключено');
    return { destroy() {} };
  }
  const onClick = () => {
    const tr = getTrack();
    if (!tr) {
      toast(t('player.locateNoTrack'), 'warning');
      return;
    }
    try {
      console.log('[PlayerActions] настройки трека → меню (теги/обрезка):', tr.name);
      sheetMenu({
        title: tr.title || tr.name,
        items: [
          trackActions.editTags(tr),
          trackActions.trim(tr),
        ],
      });
    } catch (e) {
      console.error('[PlayerActions] меню не открылось:', e);
    }
  };
  btn.addEventListener('click', onClick);
  /* TODO: Future Enhancement — третий пункт «Эквалайзер» (#/equalizer)
     и закрепляемые действия, если пользователи попросят. */
  return {
    destroy() { btn.removeEventListener('click', onClick); },
  };
}

export default { createActions };