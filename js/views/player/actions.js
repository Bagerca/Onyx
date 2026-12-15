// js/views/player/actions.js
/* ============================================================
   ONYX · Действия экрана: только «Теги» и «Обрезать».
   ФИКС 404: канонический маршрут триммера — /trim/:id (он и
   зарегистрирован в app.js); прежняя кнопка шила мимо него.
   Эквалайзер доступен в настройках и #/equalizer, коллекции —
   во вкладке снизу; с экрана плеера кнопки убраны намеренно.
   ============================================================ */
import router from '../../router.js';
import { toast } from '../../components/modal.js';

export function createActions(refs, getTrack) {
  const onClick = e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const tr = getTrack();
    if (!tr) {
      toast('Сначала выберите трек', 'warning');
      return;
    }
    const act = btn.dataset.act;
    try {
      if (act === 'tags') {
        const path = '/editor/' + encodeURIComponent(tr.id);
        console.log('[PlayerActions] tags →', path);
        router.navigate(path);
      } else if (act === 'trim') {
        const path = '/trim/' + encodeURIComponent(tr.id);
        console.log('[PlayerActions] trim →', path);
        router.navigate(path);
      }
    } catch (err) {
      console.error('[PlayerActions] навигация не удалась:', err);
      toast('Не удалось открыть экран', 'error');
    }
  };
  refs.actions.addEventListener('click', onClick);

  /* TODO: Future Enhancement — закрепляемые действия (пин EQ
     из настроек), если пользователи попросят вернуть ярлык. */
  return {
    destroy() { refs.actions.removeEventListener('click', onClick); }
  };
}

export default { createActions };