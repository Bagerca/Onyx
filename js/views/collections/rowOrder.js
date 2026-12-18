// js/views/collections/rowOrder.js
/* ============================================================
ONYX · Перетаскивание строк .col-row — ОДИН модуль на два экрана.
Раньше drag-reorder был вписан внутрь detailView, а профиль
исполнителя его не имел вовсе: отсюда и разный вид строк (у
альбома ручка порядка слева, у артиста — пустое место).
Теперь поведение общее, а разница только в том, КУДА пишется
новый порядок: альбом → collectionService.reorder,
профиль → collectionService.reorderArtist.

HTML5 DnD (десктоп). На тач-экранах порядок меняют пункты
«Выше»/«Ниже» в меню строки — они есть у обоих экранов, поэтому
ручка никогда не остаётся единственным способом переставить трек.
Модуль не знает ни про Store, ни про коллекцию: только DOM и
колбэк onReorder(from, to).
============================================================ */

const ROW_SEL = '.col-row';

/**
 * @param {HTMLElement} listEl виртуальный список
 * @param {{onReorder:(from:number,to:number)=>void|Promise<void>, rowSel?:string}} o
 * @returns {{destroy:()=>void}}
 */
export function createRowOrder(listEl, { onReorder, rowSel = ROW_SEL } = {}) {
  if (!listEl || typeof onReorder !== 'function') {
    console.warn('[RowOrder] список или onReorder не заданы — перетаскивание не подключено');
    return { destroy() {} };
  }
  let from = null;
  let alive = true;

  const clearOver = () => {
    listEl.querySelectorAll('.is-dragover').forEach(r => r.classList.remove('is-dragover'));
  };
  const rowOf = e => {
    const row = e.target.closest(rowSel);
    return row && listEl.contains(row) ? row : null;
  };
  const idxOf = row => {
    const n = Number(row && row.dataset.idx);
    return Number.isInteger(n) && n >= 0 ? n : null;
  };

  const onDragStart = e => {
    const row = rowOf(e);
    if (!row) return;
    const i = idxOf(row);
    if (i == null) return;
    from = i;
    row.classList.add('is-dragging');
    try {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(i));
    } catch (_) { /* некоторые WebView не дают писать в dataTransfer */ }
  };

  const onDragEnd = e => {
    const row = rowOf(e);
    if (row) row.classList.remove('is-dragging');
    clearOver();
    from = null;
  };

  const onDragOver = e => {
    if (from == null) return;
    const row = rowOf(e);
    if (!row) return;
    e.preventDefault();
    try { e.dataTransfer.dropEffect = 'move'; } catch (_) { /* noop */ }
    const i = idxOf(row);
    if (i === from) { clearOver(); return; }
    clearOver();
    row.classList.add('is-dragover');
  };

  const onDragLeave = e => {
    const row = rowOf(e);
    if (row) row.classList.remove('is-dragover');
  };

  const onDrop = async e => {
    if (from == null) return;
    const row = rowOf(e);
    if (!row) return;
    e.preventDefault();
    const to = idxOf(row);
    const src = from;
    clearOver();
    from = null;
    if (to == null || to === src) return;
    try { await onReorder(src, to); }
    catch (err) { console.error('[RowOrder] перестановка не удалась:', err); }
  };

  listEl.addEventListener('dragstart', onDragStart);
  listEl.addEventListener('dragend', onDragEnd);
  listEl.addEventListener('dragover', onDragOver);
  listEl.addEventListener('dragleave', onDragLeave);
  listEl.addEventListener('drop', onDrop);

  return {
    destroy() {
      if (!alive) return;
      alive = false;
      from = null;
      clearOver();
      listEl.removeEventListener('dragstart', onDragStart);
      listEl.removeEventListener('dragend', onDragEnd);
      listEl.removeEventListener('dragover', onDragOver);
      listEl.removeEventListener('dragleave', onDragLeave);
      listEl.removeEventListener('drop', onDrop);
    },
  };
}

export default { createRowOrder };