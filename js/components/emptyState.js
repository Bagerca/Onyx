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
beacon:true — живой «маяк» ожидания (аура + расходящиеся
сквиркл-волны + парящая плитка + искры) и ступенчатый вход
(.is-staged на контейнере).
НОВОЕ: action.iconOnly — кнопка-иконка без подписи (aria-label и
title несут текст для доступности). Пустые страницы стали purely
graphical: маяк + одна неоновая иконка-действие, без заголовков.
ИЗМЕНЕНО (ФИКС «КРИВОЙ ВИД ОШИБКИ»). renderEmpty рисовал контент
в любой переданный узел, а раскладка центрирования живёт на
классе .empty (flex-колонка, align/justify center). Вызовы с
голым <div> (notFound в app.js, guard-экраны коллекций/профиля/
графа) получали иконку/заголовок/текст слева, а кнопка — по
центру своей строки: экран выглядел сломанным. Теперь
renderEmpty ИДЕМПОТЕНТНО гарантирует класс раскладки .empty на
контейнере. Контейнеры со своей раскладкой (.pv-qempty шторки
очереди, .graph-stage сцены) перекрывают конфликтующие свойства
каскадом более поздних листов — их вид не меняется.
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
beacon = false,
artCls = 'empty-art',
titleCls = 'empty-title',
textCls = 'empty-text',
actionsCls = 'empty-actions',
actionCls = 'btn',
} = {}) {
const artStyle = tone ? ` style="color:var(--${tone})"` : '';
const art = beacon
? `<div class="${artCls} is-beacon"${artStyle} aria-hidden="true">
<span class="eb-aura"></span>
<span class="eb-ring eb-r1"></span>
<span class="eb-ring eb-r2"></span>
<span class="eb-ring eb-r3"></span>
<span class="eb-tile">${icon(ic)}</span>
<span class="eb-spark eb-s1"></span>
<span class="eb-spark eb-s2"></span>
<span class="eb-spark eb-s3"></span>
</div>`
: `<div class="${artCls}"${artStyle}>${icon(ic)}</div>`;
const actionBtn = (a, i) => a.iconOnly
? `<button type="button" class="${actionCls}${KIND[a.kind] || ''} empty-icon-btn" data-empty-act="${i}" aria-label="${esc(a.label)}" title="${esc(a.label)}">${a.icon ? icon(a.icon) : ''}</button>`
: `<button type="button" class="${actionCls}${KIND[a.kind] || ''}" data-empty-act="${i}">${a.icon ? icon(a.icon) : ''}<span>${esc(a.label)}</span></button>`;
return `${art}
${title ? `<div class="${titleCls}">${esc(title)}</div>` : ''}
${text ? `<div class="${textCls}">${esc(text)}</div>` : ''}
${actions.length ? `<div class="${actionsCls}">${actions.map(actionBtn).join('')}</div>` : ''}`;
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
/* Раскладка центрирования — часть контракта пустого экрана.
Голый <div> без .empty давал «кривой» вид: контент слева,
кнопка по центру. Добавляем идемпотентно; контейнеры со своей
раскладкой перекрывают её более поздними листами каскада. */
if (!el.classList.contains('empty')) el.classList.add('empty');
el.classList.toggle('is-staged', !!opts.beacon);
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