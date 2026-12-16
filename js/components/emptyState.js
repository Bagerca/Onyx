// js/components/emptyState.js
/* ============================================================
ONYX · Единый пустой/ошибочный экран.
Раньше разметка empty была написана восемь раз: библиотека ×3,
коллекции ×2, health, редактор, триммер, плеер, notFound — и в
двух местах с другими классами (.ed-empty, .pv-empty).
Теперь один билдер с переопределяемыми классами:
· cls/artCls/titleCls/textCls/actionsCls/actionCls — под любой
  контейнер, поэтому CSS приложения не меняется;
· tone — цвет арта из токена темы (--danger/--warning/…);
· actions — реальные кнопки с обработчиками, а не заглушки.
Два входа: emptyState(opts) создаёт узел, renderEmpty(el, opts)
перекрашивает существующий (библиотека держит свой [data-empty]).
============================================================ */
import { icon } from '../utils/icons.js';
import { esc } from '../utils/helpers.js';

const KIND = { primary: ' btn-primary', danger: ' btn-danger', ghost: ' btn-ghost' };

export function emptyHtml({
  icon: ic = 'info',
  title = '',
  text = '',
  actions = [],
  tone = null,
  artCls = 'empty-art',
  titleCls = 'empty-title',
  textCls = 'empty-text',
  actionsCls = 'empty-actions',
  actionCls = 'btn',
} = {}) {
  const artStyle = tone ? ` style="color:var(--${tone})"` : '';
  return `<div class="${artCls}"${artStyle}>${icon(ic)}</div>
${title ? `<div class="${titleCls}">${esc(title)}</div>` : ''}
${text ? `<div class="${textCls}">${esc(text)}</div>` : ''}
${actions.length ? `<div class="${actionsCls}">${actions.map((a, i) =>
    `<button type="button" class="${actionCls}${KIND[a.kind] || ''}" data-empty-act="${i}">${a.icon ? icon(a.icon) : ''}<span>${esc(a.label)}</span></button>`
  ).join('')}</div>` : ''}`;
}

/* Кнопки пересоздаются вместе с innerHTML — слушатели не копятся. */
function wire(el, actions) {
  actions.forEach((a, i) => {
    const btn = el.querySelector(`[data-empty-act="${i}"]`);
    if (!btn || typeof a.onClick !== 'function') return;
    btn.addEventListener('click', () => {
      try { a.onClick(); } catch (e) { console.error('[Empty] action «' + a.label + '»', e); }
    });
  });
  return el;
}

/** Перекрасить существующий контейнер (класс hidden не трогаем). */
export function renderEmpty(el, opts = {}) {
  if (!el) return null;
  el.innerHTML = emptyHtml(opts);
  return wire(el, opts.actions || []);
}

/** Создать новый контейнер. */
export function emptyState(opts = {}) {
  const el = document.createElement('div');
  el.className = opts.cls || 'empty';
  return renderEmpty(el, opts);
}

// TODO: Future Enhancement — вариант со скелетоном для состояния загрузки.
export default { emptyState, renderEmpty, emptyHtml };