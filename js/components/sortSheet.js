// js/components/sortSheet.js
/* ============================================================
ONYX · Липкий bottom-sheet сортировки.
· Выбор НЕ закрывает панель — порядок применяется сразу.
· Повторный тап по активному пункту разворачивает направление.
· Закрытие: свайп вниз (за ручку/шапку/список у верха),
тап по пустому пространству выше, крестик, Esc, смена маршрута.
ФИКС «СОРТИРОВКА НЕ РАБОТАЕТ» (библиотека + коллекции + health):
dragStart захватывал указатель (setPointerCapture) на .sort-list
уже в pointerdown. Chromium ретаргетит pointerup на элемент-
захватчик, а click отдаёт либо ближайшему общему предку, либо
самому захватчику — до кнопки .sort-item он НЕ доходил, и
обработчик выбора выходил по closest('[data-key]') === null.
Теперь:
· список только ВЗВОДИТСЯ на pointerdown, захват включается
после порога смещения вниз (реальный свайп). Тап без движения
захват не включает → click штатно приходит кнопке;
· ручка и шапка захватывают сразу (как раньше): пунктов
сортировки в них нет, «шторка липнет к пальцу» с первого px;
· явный releasePointerCapture + подавление click после драга,
чтобы отпускание пальца над пунктом не применяло сортировку.
НОВОЕ: пункты без направления (noDir) — «Вперемешку».
Повторный тап по такому пункту не инвертирует asc/desc, а
просит новую перестановку: бейдж показывает repeatLabel
(«Ещё раз») с иконкой dirIcon вместо стрелки. onChange зовётся
на КАЖДОМ тапе — вьюха генерирует новый сид перестановки.
ИЗМЕНЕНО (иконки): левый слот ВСЕГДА рисует иконку пункта
(icon(o.icon)), а не галочку на активном пункте. Активность
читается подсветкой is-active, акцентным цветом слота и бейджем
направления; aria-selected сохранён. Так «По названию» показывает
свою иконку sortName и в выбранном состоянии.
ИЗМЕНЕНО (партия U1b):
· локальный cssKey удалён — единый экранировщик селекторов
utils/dom.cssEscape (через фасад helpers), fallback для старых
WebView живёт там;
· локальный реестр таймеров заменён ОБЩИМ utils/timers.js
(гейт «шторка закрыта» передан как isAlive), поведение 1:1.
============================================================ */
import { icon } from '../utils/icons.js';
import { esc, clamp, cssEscape } from '../utils/helpers.js';
import { t } from '../utils/strings.js';
import { createTimers } from '../utils/timers.js';

const DRAG_ARM_PX = 8;          // порог распознавания свайпа по списку
const CLOSE_DY_PX = 88;         // столько px вниз — закрываем (порог прежний)
const FLICK_DY_PX = 24;
const FLICK_V = 0.5;
const CLICK_SUPPRESS_MS = 320;

export function openSortSheet({ title, options, value, dir, onChange }) {
  const opts = Array.isArray(options) ? options : [];
  if (!opts.length) {
    console.warn('[SortSheet] список пунктов пуст — шторка не открыта');
    return { close() {}, el: null };
  }
  const first = opts.find(o => o.key === value) || opts[0];
  let cur = { key: first.key, dir: dir || first.defaultDir || 'asc' };
  let closed = false;
  let drag = null;              // { id, y0, t0, dy, fromList, armed, node }
  let suppressClick = false;

  /* Единый реестр таймеров: закрытие гасит их одним clear(). */
  const timers = createTimers({ label: 'SortSheet', isAlive: () => !closed });
  const later = (fn, ms) => timers.later(fn, ms);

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
    list.innerHTML = opts.map(o => {
      const active = o.key === cur.key;
      const noDir = !!o.noDir;
      const d = active ? cur.dir : (o.defaultDir || 'asc');
      /* noDir-пункт («Вперемешку»): вместо стрелки — «Ещё раз». */
      const dirLabel = noDir ? (o.repeatLabel || '') : ((o.dirLabels && o.dirLabels[d]) || '');
      const dirIcon = noDir ? (o.dirIcon || 'refresh') : (d === 'asc' ? 'arrowUp' : 'arrowDown');
      return `
<button class="sort-item${active ? ' is-active' : ''}" data-key="${esc(o.key)}" role="option" aria-selected="${active}">
<span class="sort-check">${icon(o.icon || 'chevronRight')}</span>
<span class="sort-label">${esc(o.label)}</span>
${active ? `<span class="sort-dir">${icon(dirIcon)}<span>${esc(dirLabel)}</span></span>` : ''}
</button>`;
    }).join('');
  }

  /* ---------- выбор пункта ---------- */
  list.addEventListener('click', e => {
    if (closed) return;
    if (suppressClick) { e.preventDefault(); e.stopPropagation(); return; }
    const b = e.target.closest('[data-key]');
    if (!b) return;
    const key = b.dataset.key;
    const opt = opts.find(o => o.key === key);
    if (!opt) return;
    const repeat = key === cur.key;
    if (opt.noDir) cur = { key, dir: opt.defaultDir || 'asc' };
    else if (repeat) cur = { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' };
    else cur = { key, dir: opt.defaultDir || 'asc' };
    render();
    const row = list.querySelector(`[data-key="${cssEscape(key)}"]`);
    if (row) { void row.offsetWidth; row.classList.add('pulse'); }
    console.log('[SortSheet] выбор:', cur.key, opt.noDir ? (repeat ? '· заново' : '· включено') : '· ' + cur.dir);
    try { onChange({ ...cur }); } catch (err) { console.error('[SortSheet] onChange', err); }
  });

  /* ---------- свайп вниз для закрытия ---------- */
  function armDrag(e) {
    if (!drag || drag.armed) return;
    drag.armed = true;
    dlg.style.animation = 'none';
    dlg.style.transition = 'none';
    dlg.classList.add('is-dragging');
    try { drag.node.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
  }
  function dragStart(e) {
    if (closed) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('[data-close]')) return;
    const node = e.currentTarget;
    const fromList = node === list;
    if (fromList && list.scrollTop > 0) return;   // список скроллится, не тянем шторку
    drag = { id: e.pointerId, y0: e.clientY, t0: performance.now(), dy: 0, fromList, armed: false, node };
    /* Ручка/шапка — мгновенный захват (пунктов сортировки там нет).
    Список — отложенный: иначе захват съедает click по пункту. */
    if (!fromList) armDrag(e);
  }
  function dragMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const raw = e.clientY - drag.y0;
    if (!drag.armed) {
      if (raw < 0) { drag = null; return; }       // вверх — отдаём жест скроллу
      if (raw < DRAG_ARM_PX) return;              // ещё не свайп: тап остаётся тапом
      armDrag(e);
    }
    drag.dy = Math.max(0, raw);
    if (drag.dy > 3 && e.cancelable) e.preventDefault();
    dlg.style.transform = `translate3d(0, ${drag.dy}px, 0)`;
    dlg.style.opacity = String(1 - clamp(drag.dy / 520, 0, 0.55));
  }
  function dragEnd(e) {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    const wasArmed = drag.armed;
    const node = drag.node, pid = drag.id;
    const dy = drag.dy, dt = Math.max(1, performance.now() - drag.t0), v = dy / dt;
    drag = null;
    try { if (node) node.releasePointerCapture(pid); } catch (_) { /* noop */ }
    /* Тап без драга: ничего не трогаем — click придёт кнопке пункта. */
    if (!wasArmed) return;
    suppressClick = true;
    later(() => { suppressClick = false; }, CLICK_SUPPRESS_MS);
    dlg.classList.remove('is-dragging');
    dlg.style.transition = 'transform 200ms var(--ease), opacity 200ms var(--ease)';
    const cancelled = e && e.type === 'pointercancel';
    if (!cancelled && (dy > CLOSE_DY_PX || (dy > FLICK_DY_PX && v > FLICK_V))) {
      dlg.style.transform = 'translate3d(0, 110%, 0)';
      dlg.style.opacity = '0';
      console.log('[SortSheet] свайп вниз → закрываю');
      later(close, 190);
    } else {
      dlg.style.transform = ''; dlg.style.opacity = '';
      later(() => { dlg.style.transition = ''; }, 210);
    }
  }
  [grip, head, list].forEach(el => {
    el.addEventListener('pointerdown', dragStart);
    el.addEventListener('pointermove', dragMove, { passive: false });
    el.addEventListener('pointerup', dragEnd);
    el.addEventListener('pointercancel', dragEnd);
  });
  /* Палец отпущен вне шторки (захвата ещё не было) — жест не зависает. */
  window.addEventListener('pointerup', dragEnd);
  window.addEventListener('pointercancel', dragEnd);

  /* ---------- закрытие и уборка ---------- */
  function teardown() {
    closed = true;
    drag = null;
    suppressClick = false;
    timers.clear();
    window.removeEventListener('onyx:route', close);
    window.removeEventListener('pointerup', dragEnd);
    window.removeEventListener('pointercancel', dragEnd);
  }
  function close() {
    if (closed) return;
    teardown();
    try {
      if (dlg.open) dlg.close(); else dlg.remove();
    } catch (e) {
      console.warn('[SortSheet] закрытие:', e && e.message);
      try { dlg.remove(); } catch (_) { /* noop */ }
    }
  }
  dlg.querySelector('[data-close]').addEventListener('click', close);
  dlg.addEventListener('click', e => {
    if (suppressClick) return;
    if (e.target === dlg) close();
  });
  dlg.addEventListener('close', () => { teardown(); dlg.remove(); });
  window.addEventListener('onyx:route', close);

  render();
  document.body.appendChild(dlg);
  try { dlg.showModal(); }
  catch (e) { console.warn('[SortSheet] showModal:', e && e.message); dlg.setAttribute('open', ''); }
  console.log('[SortSheet] открыта:', title, '· пунктов', opts.length, '· активен', cur.key);
  return { close, el: dlg };
}
export default { openSortSheet };