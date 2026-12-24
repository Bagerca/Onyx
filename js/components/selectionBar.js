// js/components/selectionBar.js
/* ============================================================
ONYX · Панель массового выбора треков для очереди.
Нижняя липкая панель экрана (data-taskbar): «Выбрано: N»,
«Добавить в очередь» (primary, disabled при 0) и «Отмена».
Состояние выбора живёт В STORE (ui.queuePick), писатель —
services/queueSelection.js; панель только читает и красит.
Механика подъёма хотбара/тостов — существующая: miniPlayer/
taskbar.js замеряет [data-taskbar] и пишет --taskbar-h.
Панель монтируется в корень вьюхи ТОЛЬКО на время режима:
active=true → append + onModeChange(true) (вьюха вешает
.is-picking и пересобирает окно списка), active=false → снятие.
Первичный монтаж при уже активном режиме тоже зовёт колбэк;
первичный «неактивен» — нет (нечего снимать).
Счётчик и disabled красятся лишь при реальном изменении —
тики плеера и батчи тегов не трогают DOM панели.
Контракт: createSelectionBar({root, getSource, onModeChange})
→ { destroy() }. destroy обязателен в cleanup вьюхи.
============================================================ */
import store from '../store.js';
import queueSelection from '../services/queueSelection.js';
import { icon } from '../utils/icons.js';
import { esc } from '../utils/helpers.js';
import { t } from '../utils/strings.js';

/**
 * @param {Object} o
 * @param {HTMLElement} o.root             корень вьюхи (flex-колонка)
 * @param {()=>Object|null} [o.getSource]  источник очереди текущего экрана
 * @param {(active:boolean)=>void} [o.onModeChange] вход/выход режима
 */
export function createSelectionBar({ root, getSource = () => null, onModeChange = () => {} } = {}) {
  if (!root) {
    console.warn('[PickBar] root не передан — панель выбора не смонтирована');
    return { destroy() {} };
  }

  let alive = true;
  let mounted = false;
  let lastActive = null;
  let lastCount = -1;

  const el = document.createElement('div');
  el.className = 'pick-bar';
  el.setAttribute('data-taskbar', '');
  el.setAttribute('role', 'toolbar');
  el.setAttribute('aria-label', t('queue.pick.bar'));
  el.innerHTML = `
<span class="pick-count" data-count aria-live="polite"></span>
<button type="button" class="btn btn-s btn-ghost pick-cancel" data-cancel>${icon('close')}<span>${esc(t('common.cancel'))}</span></button>
<button type="button" class="btn btn-s btn-primary pick-confirm" data-confirm>${icon('plus')}<span>${esc(t('queue.pick.confirm'))}</span></button>`;

  const countEl = el.querySelector('[data-count]');
  const confirmBtn = el.querySelector('[data-confirm]');
  const cancelBtn = el.querySelector('[data-cancel]');

  function paint() {
    if (!alive) return;
    const pick = store.get().ui.queuePick || { active: false, ids: [] };
    const active = !!pick.active;
    const n = (pick.ids || []).length;

    if (active !== lastActive) {
      const first = lastActive === null;
      lastActive = active;
      if (active && !mounted) { root.appendChild(el); mounted = true; }
      else if (!active && mounted) { el.remove(); mounted = false; }
      /* Первичный «неактивен» не требует пересборки списка. */
      if (!first || active) {
        try { onModeChange(active); }
        catch (e) { console.warn('[PickBar] onModeChange', e && e.message); }
      }
    }

    if (n !== lastCount) {
      lastCount = n;
      countEl.textContent = t('queue.pick.count', { n });
      confirmBtn.disabled = n === 0;
    }
  }

  const onConfirm = () => {
    if (!alive) return;
    try { queueSelection.confirm(getSource()); }
    catch (e) { console.error('[PickBar] добавление в очередь не удалось:', e); }
  };
  const onCancel = () => {
    if (!alive) return;
    try { queueSelection.cancel(); }
    catch (e) { console.warn('[PickBar] cancel', e && e.message); }
  };

  confirmBtn.addEventListener('click', onConfirm);
  cancelBtn.addEventListener('click', onCancel);

  const un = store.subscribe(['ui'], paint, s => [s.ui.queuePick]);
  paint();
  console.log('[PickBar] панель выбора готова (подписка на ui.queuePick)');

  // TODO: Future Enhancement — «выбрать все видимые» третьей кнопкой
  // поверх того же состояния queuePick.
  return {
    destroy() {
      if (!alive) return;
      alive = false;
      un();
      confirmBtn.removeEventListener('click', onConfirm);
      cancelBtn.removeEventListener('click', onCancel);
      if (mounted) { try { el.remove(); } catch (_) { /* noop */ } mounted = false; }
      lastActive = null;
      lastCount = -1;
    },
  };
}

export default { createSelectionBar };