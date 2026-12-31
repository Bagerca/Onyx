// js/components/trackCard.js
/* ============================================================
ONYX · ФАБРИКА строк треков — единственный источник разметки.
· общие части: coverHtml / metaHtml / durHtml / moreHtml / eqHtml;
· сборка: rowHtml({leading, cover, meta, eq, dur, trailing});
· варианты-обёрки: trackRow · collectionRow · healthRow ·
pickerRow · queueRow · searchRowHtml.
ЕДИНАЯ НУМЕРОВАННАЯ СТРОКА: collectionRow обслуживает и альбом,
и профиль исполнителя ОДНОЙ разметкой — ручка порядка + номер,
обложка, кредиты, длительность, меню. Варианта «без ручки» больше
нет: порядок треков профиля теперь тоже управляемый
(collectionService.reorderArtist), поэтому ручка настоящая на
обоих экранах, а не декорация. Различие контекста передаётся
единственным флагом showAlbum (в профиле артиста альбомный
суффикс уместен, на странице альбома он избыточен).
Импортирует спектр-драйвер: он обязан загрузиться вместе с
разметкой индикатора, иначе точка останется статичной.
МАССОВЫЙ ВЫБОР В ОЧЕРЕДЬ: опциональный pick-слот.
pick = {selected:boolean} | null. При pick строка получает
ведущий ПОЛЫЙ КВАДРАТ (.track-pick, data-pick) и класс
.is-picked при отметке; aria-pressed несёт состояние для
клавиатуры/скринридеров. Разметка квадрата — ОДИН источник
(pickHtml): trackList переключает его тем же контрактом при
тапе, поэтому «пустой/отмеченный» вид не разъезжается.
ИЗМЕНЕНО (ФИКС ОТМЕТКИ МАССОВОГО ВЫБОРА): pickHtml теперь
ВСЕГДА кладёт иконку check внутрь квадрата, а видимость гейтит
CSS (.track-pick svg скрыт, .is-on svg показан). Прежде иконка
вставлялась только при отметке, а trackList пересобирал узел
через outerHTML — новый узел рождался сразу в конечном
состоянии, transition не отрабатывал и «поп» галочки был
невозможен. Теперь состояние — это КЛАСС на живом узле:
CSS-анимация scale/opacity работает, разметка не дублируется.
Без pick строки рендерятся ДОСЛОВНО как раньше (превью
редактора, health, пикер коллекций не затронуты).
============================================================ */
import { icon } from '../utils/icons.js';
import { esc, fmtTime } from '../utils/helpers.js';
import { t } from '../utils/strings.js';
import { creditsHtml, creditsText } from '../utils/credits.js';
import spectrum from './spectrum.js';
/* ---------- общие части ---------- */
export function coverHtml(track, url, cls = 'track-cover', { attr = 'data-cover', placeholder = null } = {}) {
const inner = url ? `<img src="${url}" alt="" loading="lazy">` : (placeholder || icon('music'));
return `<div class="${cls}" ${attr}>${inner}</div>`;
}
export function eqHtml(playing) { return spectrum.eqMarkup(playing); }
/** Ведущий квадрат массового выбора: полый → акцентная галочка.
 *  Иконка присутствует ВСЕГДА; видимость и «поп» — кожа CSS. */
export function pickHtml(pick) {
if (!pick) return '';
const on = !!pick.selected;
return `<span class="track-pick${on ? ' is-on' : ''}" data-pick aria-hidden="true">${icon('check')}</span>`;
}
/** sub — уже готовая разметка (creditsHtml либо esc(plain)). */
export function metaHtml({ title, titleCls = '', sub = '', subTitle = '', extra = '' }) {
return `<div class="track-meta">
<div class="track-title${titleCls ? ' ' + titleCls : ''}">${esc(title)}</div>
<div class="track-artist"${subTitle ? ` title="${esc(subTitle)}"` : ''}>${sub}</div>
${extra}
</div>`;
}
export function durHtml(seconds, cls = 'track-dur') {
return `<span class="${cls}">${fmtTime(seconds)}</span>`;
}
export function moreHtml(id, { attr = 'data-more', label = null, cls = 'icon-btn track-more' } = {}) {
return `<button class="${cls}" ${attr}="${esc(id)}" aria-label="${esc(label || t('menu.details'))}">${icon('more')}</button>`;
}
/** Каркас строки: слоты в фиксированном порядке. */
export function rowHtml({
cls = 'track-row',
id = null,
idAttr = 'data-id',
attrs = '',
role = null,
tabindex = null,
ariaLabel = null,
draggable = false,
leading = '',
cover = '',
meta = '',
eq = '',
dur = null,
durCls = 'track-dur',
trailing = '',
}) {
const a = [
`class="${cls}"`,
id != null ? `${idAttr}="${esc(id)}"` : '',
draggable ? 'draggable="true"' : '',
role ? `role="${role}"` : '',
tabindex != null ? `tabindex="${tabindex}"` : '',
ariaLabel ? `aria-label="${esc(ariaLabel)}"` : '',
attrs,
].filter(Boolean).join(' ');
return `<div ${a}>
${leading}${cover}${meta}${eq}${dur != null ? durHtml(dur, durCls) : ''}${trailing}
</div>`;
}
/* ---------- варианты ---------- */
/** Канон библиотеки (он же превью редактора). pick — режим выбора. */
export function trackRow(track, { url = null, current = false, playing = false, pick = null } = {}) {
return rowHtml({
id: track.id,
cls: 'track-row' + (current ? ' is-current' : '') + (pick && pick.selected ? ' is-picked' : ''),
role: 'button',
tabindex: 0,
ariaLabel: track.title,
attrs: pick ? `aria-pressed="${!!pick.selected}"` : '',
leading: pickHtml(pick),
cover: coverHtml(track, url),
meta: metaHtml({
title: track.title,
sub: creditsHtml(track, { album: true }),
subTitle: creditsText(track, { album: true }),
}),
eq: current ? eqHtml(playing) : '',
dur: track.duration,
trailing: moreHtml(track.id),
});
}
/**
* Нумерованная строка: альбом И профиль исполнителя.
* Ручка порядка + номер↔живая точка, единая для обоих экранов.
* showAlbum — альбомный суффикс в строке авторства.
* pick — ведущий квадрат массового выбора (ручка и номер
* скрываются CSS режима .is-picking — геометрия как в библиотеке).
*/
export function collectionRow(track, {
index = 0,
url = null,
current = false,
playing = false,
showAlbum = false,
pick = null,
} = {}) {
return rowHtml({
cls: 'track-row col-row' + (current ? ' is-current' : '') + (pick && pick.selected ? ' is-picked' : ''),
id: track.id,
attrs: `data-idx="${index}"` + (pick ? ` aria-pressed="${!!pick.selected}"` : ''),
draggable: true,
leading: `${pickHtml(pick)}<span class="col-handle" title="${esc(t('collections.dragHint'))}">${icon('queue')}</span>
<span class="col-num" data-num data-mode="${current ? 'eq' : 'num'}">${current ? eqHtml(playing) : esc(String(index + 1))}</span>
`,
cover: coverHtml(track, url),
meta: metaHtml({
title: track.title,
sub: creditsHtml(track, { album: showAlbum }),
subTitle: creditsText(track, { album: showAlbum }),
}),
dur: track.duration,
trailing: moreHtml(index, { attr: 'data-rmore', label: 'menu' }),
});
}
/** Настройка треков: обложка-состояние + бейджи проблем + «Исправить». */
export function healthRow(track, { url = null, badges = '' } = {}) {
const missing = !track.coverKey;
return rowHtml({
cls: 'track-row health-row',
id: track.id,
idAttr: 'data-hid',
cover: coverHtml(track, url, 'track-cover' + (missing ? ' is-missing' : ''), {
attr: 'data-hcover',
placeholder: missing ? icon('alert') : null,
}),
meta: metaHtml({
title: track.title || track.name,
titleCls: track.title ? '' : 'is-missing',
sub: esc(track.artist || t('library.unknownArtist')),
extra: `<div class="hbadges">${badges}</div>`,
}),
trailing: `<button class="btn btn-s health-fix" data-fix="${esc(track.id)}" title="${esc(t('health.fix'))}">${icon('edit')}<span>${esc(t('health.fix'))}</span></button>`,
});
}
/** Пикер добавления в коллекцию: чекбокс вместо меню. */
export function pickerRow(track, { selected = false, url = null } = {}) {
return rowHtml({
cls: 'track-row picker-row' + (selected ? ' is-selected' : ''),
id: track.id,
idAttr: 'data-pid',
leading: `<span class="picker-check">${selected ? icon('check') : ''}</span>
`,
cover: coverHtml(track, url),
meta: metaHtml({
title: track.title,
sub: esc(track.artist || t('library.unknownArtist')),
}),
dur: track.duration,
});
}
/** Шторка очереди: тот же вид, что библиотека, но строка — <button>. */
export function queueRow(track, { current = false, playing = false, url = null } = {}) {
return `<button class="pv-qrow${current ? ' is-current' : ''}" data-qid="${esc(track.id)}" type="button" aria-label="${esc(track.title || track.name || '')}">
${coverHtml(track, url)}
${metaHtml({
title: track.title || track.name || '',
sub: creditsHtml(track),
subTitle: creditsText(track),
})}
${current ? eqHtml(playing) : ''}
${durHtml(track.duration || 0)}
</button>`;
}
/** Строка выпадающей подсказки поиска (трек или коллекция). */
export function searchRowHtml({ id, active = false, cover = null, title = '', sub = '', subTitle = '', dur = 0 }) {
return `<button class="search-item${active ? ' is-active' : ''}" data-sid="${esc(id)}">
<span class="search-cover" data-scover="${esc(id)}">${cover || icon('music')}</span>
<span class="search-meta"><span class="search-title">${esc(title)}</span><span class="search-artist"${subTitle ? ` title="${esc(subTitle)}"` : ''}>${sub}</span></span>
${durHtml(dur)}
</button>`;
}
// TODO: Future Enhancement — вариант 'compact' для плотной ступени без обложки.
export default {
coverHtml, eqHtml, pickHtml, metaHtml, durHtml, moreHtml, rowHtml,
trackRow, collectionRow, healthRow, pickerRow, queueRow, searchRowHtml,
};