/* ============================================================
ONYX · Липкий bottom-sheet сортировки.
· Выбор НЕ закрывает панель — порядок применяется сразу.
· Повторный тап по активному пункту разворачивает направление.
· Закрытие: свайп вниз (за ручку/шапку/список у верха),
тап по пустому пространству выше, крестик, Esc, смена маршрута.
============================================================ */
import { icon } from '../utils/icons.js';
import { esc, clamp } from '../utils/helpers.js';
import { t } from '../utils/strings.js';
export function openSortSheet({ title, options, value, dir, onChange }) {
const first = options.find(o => o.key === value) || options[0];
let cur = { key: first.key, dir: dir || first.defaultDir || 'asc' };
let closed = false;
const dlg = document.createElement('dialog');
dlg.className = 'modal sheet sort-sheet';
dlg.innerHTML = `
<div class="sort-grip" data-grip role="presentation"><i></i></div>
<div class="modal-head" data-head>
<div class="modal-title">${esc(title)}</div>
<button class="icon-btn" data-close aria-label="${esc(t('common.close'))}">${icon('close')}</button>
</div>
<div class="sort-list" data-list role="listbox" aria-label="${esc(title)}"></div>`;
const list = dlg.querySelector('[data-list]');
const grip = dlg.querySelector('[data-grip]');
const head = dlg.querySelector('[data-head]');
function render() {
list.innerHTML = options.map(o => {
const active = o.key === cur.key;
const d = active ? cur.dir : (o.defaultDir || 'asc');
const dirLabel = (o.dirLabels && o.dirLabels[d]) || '';
return `
<button class="sort-item${active ? ' is-active' : ''}" data-key="${esc(o.key)}" role="option" aria-selected="${active}">
<span class="sort-check">${active ? icon('check') : icon(o.icon || 'chevronRight')}</span>
<span class="sort-label">${esc(o.label)}</span>
${active ? `<span class="sort-dir">${icon(d === 'asc' ? 'arrowUp' : 'arrowDown')}<span>${esc(dirLabel)}</span></span>` : ''}
</button>`;
}).join('');
}
function close() {
if (closed) return;
closed = true;
window.removeEventListener('onyx:route', close);
if (dlg.open) dlg.close(); else dlg.remove();
}
list.addEventListener('click', e => {
const b = e.target.closest('[data-key]');
if (!b) return;
const key = b.dataset.key;
const opt = options.find(o => o.key === key);
if (!opt) return;
if (key === cur.key) cur = { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' };
else cur = { key, dir: opt.defaultDir || 'asc' };
render();
const row = list.querySelector(`[data-key="${CSS.escape(key)}"]`);
if (row) { void row.offsetWidth; row.classList.add('pulse'); }
try { onChange({ ...cur }); } catch (err) { console.error('[SortSheet] onChange', err); }
});
/* --- Свайп вниз для закрытия --- */
let drag = null;
function dragStart(e) {
if (closed) return;
if (e.pointerType === 'mouse' && e.button !== 0) return;
if (e.currentTarget === list && list.scrollTop > 0) return;
if (e.target.closest('[data-close]')) return;
drag = { id: e.pointerId, y0: e.clientY, t0: performance.now(), dy: 0, fromList: e.currentTarget === list };
dlg.style.animation = 'none';
dlg.style.transition = 'none';
dlg.classList.add('is-dragging');
try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
}
function dragMove(e) {
if (!drag || e.pointerId !== drag.id) return;
const raw = e.clientY - drag.y0;
if (drag.fromList && raw < 0) { drag = null; dlg.classList.remove('is-dragging'); dlg.style.transition = ''; return; }
drag.dy = Math.max(0, raw);
if (drag.dy > 3 && e.cancelable) e.preventDefault();
dlg.style.transform = `translate3d(0, ${drag.dy}px, 0)`;
dlg.style.opacity = String(1 - clamp(drag.dy / 520, 0, 0.55));
}
function dragEnd(e) {
if (!drag || (e && e.pointerId !== drag.id)) return;
const dy = drag.dy, dt = Math.max(1, performance.now() - drag.t0), v = dy / dt;
drag = null;
dlg.classList.remove('is-dragging');
dlg.style.transition = 'transform 200ms var(--ease), opacity 200ms var(--ease)';
if (dy > 88 || (dy > 24 && v > 0.5)) {
dlg.style.transform = 'translate3d(0, 110%, 0)';
dlg.style.opacity = '0';
setTimeout(close, 190);
} else {
dlg.style.transform = ''; dlg.style.opacity = '';
setTimeout(() => { dlg.style.transition = ''; }, 210);
}
}
[grip, head, list].forEach(el => {
el.addEventListener('pointerdown', dragStart);
el.addEventListener('pointermove', dragMove, { passive: false });
el.addEventListener('pointerup', dragEnd);
el.addEventListener('pointercancel', dragEnd);
});
dlg.querySelector('[data-close]').addEventListener('click', close);
dlg.addEventListener('click', e => { if (e.target === dlg) close(); });
dlg.addEventListener('close', () => { closed = true; window.removeEventListener('onyx:route', close); dlg.remove(); });
window.addEventListener('onyx:route', close);
render();
document.body.appendChild(dlg);
dlg.showModal();
return { close, el: dlg };
}
export default { openSortSheet };