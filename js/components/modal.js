// js/components/modal.js
/* ============================================================
ONYX · <dialog>-модалки (центрированы), bottom-sheet, confirm,
тосты с action (undo).
ИЗМЕНЕНО (УНИФИКАЦИЯ МЕНЮ ТРЕКА): sheetMenu поддерживает
АДДИТИВНЫЙ флаг disabled у пункта — «Выше»/«Ниже» на краях
списка остаются видимыми, но неактивными (стабильная высота
меню, честная граница порядка). Нативный disabled блокирует
клик и фокус; кожа — .sheet-item[disabled] в overlay.css.
Клик пункта обёрнут в try/catch: ошибка действия не роняет
шторку и видна в консоли. Остальное поведение 1:1.
============================================================ */
import { icon } from '../utils/icons.js';
import { esc } from '../utils/helpers.js';
import { t } from '../utils/strings.js';
let toastBox = null;
export function toast(msg, type = 'info', ms = 3200, action = null) {
  if (!toastBox) { toastBox = document.createElement('div'); toastBox.className = 'toasts'; toastBox.setAttribute('aria-live', 'polite'); document.body.appendChild(toastBox); }
  while (toastBox.children.length >= 4) toastBox.firstChild.remove();
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const ic = { success: 'check', error: 'alert', warning: 'alert', info: 'info' }[type] || 'info';
  el.innerHTML = `${icon(ic)}<span class="toast-msg">${esc(msg)}</span>`;
  if (action) {
    const b = document.createElement('button');
    b.className = 'toast-action'; b.textContent = action.label;
    b.addEventListener('click', () => { try { action.onClick(); } catch (e) { console.error('[Toast] action', e); } el.classList.add('out'); setTimeout(() => el.remove(), 300); });
    el.appendChild(b);
  }
  toastBox.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, ms);
}
export function openModal({ title, body, actions = [], sheet = false, wide = false, onClose = null }) {
  const dlg = document.createElement('dialog');
  dlg.className = 'modal' + (sheet ? ' sheet' : '') + (wide ? ' modal-wide' : '');
  dlg.innerHTML = `
<div class="modal-head">
<div class="modal-title">${esc(title)}</div>
<button class="icon-btn" data-close aria-label="${esc(t('common.close'))}">${icon('close')}</button>
</div>
<div class="modal-body"></div>
${actions.length ? '<div class="modal-actions"></div>' : ''}`;
  const bodyEl = dlg.querySelector('.modal-body');
  if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.appendChild(body);
  const close = () => { if (dlg.open) dlg.close(); };
  dlg.querySelector('[data-close]').addEventListener('click', close);
  dlg.addEventListener('click', e => { if (e.target === dlg) close(); });
  dlg.addEventListener('close', () => { dlg.remove(); if (onClose) onClose(); });
  const actBox = dlg.querySelector('.modal-actions');
  actions.forEach(a => {
    const b = document.createElement('button');
    b.className = 'btn ' + (a.kind === 'primary' ? 'btn-primary' : a.kind === 'danger' ? 'btn-danger' : 'btn-ghost');
    b.textContent = a.label;
    b.addEventListener('click', () => a.onClick ? a.onClick(close) : close());
    actBox.appendChild(b);
  });
  document.body.appendChild(dlg);
  dlg.showModal();
  return { close, el: dlg, body: bodyEl };
}
export function confirmDialog({ title, text, confirmLabel, danger = false }) {
  return new Promise(resolve => {
    let done = false;
    openModal({
      title, body: `<p class="muted" style="line-height:1.6">${esc(text)}</p>`,
      actions: [
        { label: t('common.cancel'), kind: 'ghost', onClick: close => { done = true; close(); resolve(false); } },
        { label: confirmLabel || t('common.ok'), kind: danger ? 'danger' : 'primary', onClick: close => { done = true; close(); resolve(true); } }
      ],
      onClose: () => { if (!done) resolve(false); }
    });
  });
}
export function sheetMenu({ title, items }) {
  const dlg = document.createElement('dialog');
  dlg.className = 'modal sheet';
  dlg.innerHTML = `
<div class="modal-head"><div class="modal-title">${esc(title)}</div>
<button class="icon-btn" data-close aria-label="${esc(t('common.close'))}">${icon('close')}</button></div>
<div class="sheet-list"></div>`;
  const list = dlg.querySelector('.sheet-list');
  const close = () => { if (dlg.open) dlg.close(); };
  items.forEach(it => {
    const b = document.createElement('button');
    b.className = 'sheet-item' + (it.danger ? ' danger' : '');
    /* disabled: пункт видим, но неактивен (края списка порядка). */
    if (it.disabled) b.disabled = true;
    b.innerHTML = `${icon(it.icon || 'chevronRight')}<span>${esc(it.label)}</span>`;
    b.addEventListener('click', () => {
      close();
      setTimeout(() => {
        try { it.onClick && it.onClick(); }
        catch (e) { console.error('[Sheet] действие «' + it.label + '»', e); }
      }, 60);
    });
    list.appendChild(b);
  });
  dlg.querySelector('[data-close]').addEventListener('click', close);
  dlg.addEventListener('click', e => { if (e.target === dlg) close(); });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.appendChild(dlg);
  dlg.showModal();
}