// js/views/player/queueSheet.js
/* ============================================================
ONYX · Очередь воспроизведения — bottom-sheet на <dialog>.
Нативный showModal: фокус-трап и Esc бесплатно. Клик по фону
закрывает, текущий трек подсвечен и доскроллен в центр.
УНИФИКАЦИЯ: строка — trackCard.queueRow (вид библиотеки:
обложка + credits + eq + длительность). Список ВИРТУАЛИЗИРОВАН
(VirtualList) — очередь из тысяч треков не взрывает DOM;
обложки ленивые через coverLoader (только видимое окно).
ИЗМЕНЕНО (партия U1b-2): селектор обложки строки экранируется
ОБЩИМ cssEscape из helpers (fallback для старых WebView).
ИЗМЕНЕНО (партия U2): центрирование к текущему треку переехало
на общий VirtualList.scrollToIndex(idx) — геометрия прокрутки
теперь принадлежит списку, а не копии формулы в шторке.
============================================================ */
import store from '../../store.js';
import VirtualList from '../../components/virtualList.js';
import { createCoverLoader } from '../../components/coverLoader.js';
import { queueRow } from '../../components/trackCard.js';
import { icon } from '../../utils/icons.js';
import { esc, cssEscape } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';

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
<div class="pv-qlist" data-list></div>
${tracks.length ? `<footer class="pv-sheet-foot">
<button class="pv-sheet-clear" data-clear type="button">${esc(t('common.clear'))}</button>
</footer>` : ''}
</div>`;
  document.body.appendChild(dlg);
  const listEl = dlg.querySelector('[data-list]');
  /* ---------- ленивые обложки видимого окна ---------- */
  const covers = createCoverLoader({
    onPaint: (tr, url) => {
      const el = listEl.querySelector(`[data-qid="${cssEscape(tr.id)}"] [data-cover]`);
      if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
    }
  });
  let vlist = null;
  if (tracks.length) {
    const playing = store.get().player.playing;
    vlist = new VirtualList(listEl, tr => queueRow(tr, {
      current: tr.id === currentId,
      playing,
      url: covers.urlFor(tr),
    }), { keyOf: tr => tr.id });
    vlist.onPaint = items => covers.load(items);
    vlist.setItems(tracks);
  } else {
    listEl.innerHTML = `<p class="pv-qrow-empty">${esc(t('player.queueEmpty'))}</p>`;
  }
  const close = () => {
    covers.destroy();
    if (vlist) vlist.destroy();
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
  /* Текущий трек — в центр видимой области (общий scrollToIndex). */
  if (vlist && currentId) {
    const idx = tracks.findIndex(tr => tr.id === currentId);
    if (idx >= 0) {
      requestAnimationFrame(() => {
        try { vlist.scrollToIndex(idx); }
        catch (e) { console.warn('[PlayerScreen] queue center', e && e.message); }
      });
    }
  }
  console.log('[PlayerScreen] очередь открыта:', tracks.length);
  /* TODO: Future Enhancement — drag-reorder очереди (pointer
  events + нативный reorder Media3, см. TODO в PlaybackService). */
  return { close, el: dlg };
}
export default { openQueueSheet };