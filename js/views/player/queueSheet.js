// js/views/player/queueSheet.js
/* ============================================================
   ONYX · Очередь воспроизведения — bottom-sheet на <dialog>.
   Нативный showModal: фокус-трап и Esc бесплатно. Клик по фону
   закрывает, текущий трек подсвечен и доскроллен в центр.
   ============================================================ */
import { icon } from '../../utils/icons.js';
import { esc, fmtTime } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';

function rowHtml(tr, current) {
  return `<button class="pv-qrow${current ? ' is-current' : ''}" data-qid="${esc(tr.id)}" type="button">
    <span class="pv-qrow-main">
      <b>${esc(tr.title || tr.name || '')}</b>
      <i>${esc(tr.artist || '')}</i>
    </span>
    <span class="pv-qrow-dur">${fmtTime(tr.duration || 0)}</span>
  </button>`;
}

export function openQueueSheet({ tracks, currentId, onPick, onClear }) {
  const dlg = document.createElement('dialog');
  dlg.className = 'pv-sheet';
  dlg.setAttribute('aria-label', t('player.queue'));
  dlg.innerHTML = `
    <div class="pv-sheet-in">
      <header class="pv-sheet-head">
        <h2>${esc(t('player.queue'))}</h2>
        <span class="pv-sheet-count">${tracks.length}</span>
        <button class="pv-icon-btn" data-close type="button" aria-label="${esc(t('common.close'))}">${icon('close')}</button>
      </header>
      <div class="pv-qlist" data-list>
        ${tracks.length
          ? tracks.map(tr => rowHtml(tr, tr.id === currentId)).join('')
          : `<p class="pv-qrow-empty">Очередь пуста</p>`}
      </div>
      ${tracks.length ? `<footer class="pv-sheet-foot">
        <button class="pv-sheet-clear" data-clear type="button">${esc(t('common.clear'))}</button>
      </footer>` : ''}
    </div>`;
  document.body.appendChild(dlg);

  const close = () => {
    try { dlg.close(); } catch { /* noop */ }
    dlg.remove();
  };

  dlg.addEventListener('click', e => {
    if (e.target === dlg) { close(); return; }
    const row = e.target.closest('[data-qid]');
    if (row) {
      const id = row.dataset.qid;
      close();
      try { onPick && onPick(id); }
      catch (err) { console.warn('[PlayerScreen] queue pick', err && err.message); }
      return;
    }
    if (e.target.closest('[data-clear]')) {
      close();
      try { onClear && onClear(); }
      catch (err) { console.warn('[PlayerScreen] queue clear', err && err.message); }
      return;
    }
    if (e.target.closest('[data-close]')) close();
  });
  dlg.addEventListener('cancel', close);

  try { dlg.showModal(); }
  catch (e) { console.warn('[PlayerScreen] showModal', e && e.message); dlg.setAttribute('open', ''); }

  const cur = dlg.querySelector('.pv-qrow.is-current');
  if (cur) requestAnimationFrame(() => { try { cur.scrollIntoView({ block: 'center' }); } catch { /* noop */ } });
  console.log('[PlayerScreen] очередь открыта:', tracks.length);

  /* TODO: Future Enhancement — drag-reorder очереди (pointer
     events + нативный reorder Media3, см. TODO в PlaybackService). */
  return { close, el: dlg };
}

export default { openQueueSheet };