// js/views/collections/mergeDialog.js
/* ============================================================
ONYX · Объединение профилей исполнителей — диалог настройки.
Модалка по паттерну collections/picker.js: поиск + VirtualList +
чекбоксы; разметка строки — trackCard.rowHtml/metaHtml (классы
.picker-*), поведение — components/trackList.js, новых стилей не
требует.
· базовый профиль зафиксирован сверху, остальные — мультивыбор;
· «Отображаемое имя» — селект из имён базового + выбранных
(у объединённых групп — все имена участников);
· confirm → artistMergeService.merge(keys, name): сервис сам
разворачивает уже объединённые группы и шлёт 'onyx:artists-changed';
· confirmUnmerge — danger-confirm разъединения (теги не меняются).
Аватары строк ленивые (artistAvatarService), кэш на инстанс,
устаревшие paint-запросы гасятся флагом alive. Cleanup обязателен.
ИЗМЕНЕНО (декомпозиция, партия D): локальный namesOf удалён —
имена участников даёт общий collections/shared.groupNames;
перебор аватаров avatarOf заменён общим
artistAvatarService.resolveGroup (дедуп и grace-revoke внутри
сервиса, параллельных objectURL не создаётся).
ИЗМЕНЕНО (партия U1b-2): селектор аватара строки экранируется
ОБЩИМ cssEscape из helpers (fallback для старых WebView).
ИЗМЕНЕНО (партия W2): «Отображаемое имя» больше не нативный
<select> — общее ядро components/select.js.
КЛИППИНГ: поле лежит в .modal-body (overflow-y:auto +
overflow-x:hidden), поэтому absolute-меню обрезалось краем тела
диалога. Селект создаётся с portal:true — dropdown переносит узел
меню в сам <dialog> (top-layer) и позиционирует fixed, клип тела
больше не действует; boundary не задан, чтобы меню получало весь
вьюпорт, а не короткую видимую полосу тела.
Динамический состав имён идёт через setOptions(list, preferred)
вместо пересборки <option>. destroy() селекта добавлен в dispose.
Классы, data-атрибуты, тексты и порядок действий прежние.
============================================================ */
import collectionService from '../../services/collectionService.js';
import mergeService from '../../services/artistMergeService.js';
import artistAvatarService from '../../services/artistAvatarService.js';
import VirtualList from '../../components/virtualList.js';
import { rowHtml, metaHtml } from '../../components/trackCard.js';
import { createTrackList } from '../../components/trackList.js';
import { createSelect } from '../../components/select.js';
import { openModal, confirmDialog, toast } from '../../components/modal.js';
import { icon } from '../../utils/icons.js';
import { esc, debounce, collator, cssEscape } from '../../utils/helpers.js';
import { matchesQuery } from '../../utils/search.js';
import { artistKey } from '../../utils/credits.js';
import { t, plural } from '../../utils/strings.js';
import { groupNames } from './shared.js';
/* Ключи группы: у объединённой — все участники, у обычной — один. */
const keysOf = g => (g && g.merged && Array.isArray(g.keys) && g.keys.length)
? g.keys
: [g && g.key].filter(Boolean);
/** Строка кандидата: чекбокс + аватар + имя + роли (канон trackCard). */
function rowFor(g, selected) {
const n = g.memberCount || keysOf(g).length;
const sub = t('artists.roles', { main: g.mainCount, feat: g.featCount }) +
(g.merged ? ' · ' + n + ' ' + plural('profiles', n) : '');
return rowHtml({
cls: 'track-row picker-row' + (selected ? ' is-selected' : ''),
id: g.key,
idAttr: 'data-mkey',
role: 'button',
tabindex: 0,
ariaLabel: g.name,
leading: `<span class="picker-check">${selected ? icon('check') : ''}</span>`,
cover: `<div class="track-cover" data-mcover="${esc(g.key)}">${icon('user')}</div>`,
meta: metaHtml({ title: g.name, sub: esc(sub), subTitle: groupNames(g).join(' · ') }),
});
}
/**
* Диалог объединения. base — текущий профиль (может быть уже объединённым).
* onMerged(group) зовётся ПОСЛЕ успешного коммита (group — запись сервиса,
* канонический ключ = group.keys[0]).
*/
export function openMergeDialog(base, { onMerged = () => {} } = {}) {
if (!base) return null;
const baseKeys = new Set(keysOf(base));
const candidates = collectionService.artists()
.filter(g => g.key !== base.key && !keysOf(g).some(k => baseKeys.has(k)));
if (!candidates.length) {
toast(t('artists.mergeNoCandidates'), 'info');
return null;
}
candidates.sort((a, b) => (b.count || 0) - (a.count || 0) || collator.compare(a.name, b.name));
const byKey = new Map(candidates.map(g => [g.key, g]));
const selected = new Set();
const avCache = new Map();      // key → url | null
const avPending = new Set();
let alive = true, disposed = false, busy = false;
const body = document.createElement('div');
body.className = 'picker';
body.innerHTML = `
<p class="form-hint muted">${esc(t('artists.mergeHint'))}</p>
<p class="form-hint" data-base></p>
<div class="searchbar">${icon('search')}<input class="input" data-msearch type="search" placeholder="${esc(t('artists.mergeSearch'))}" autocomplete="off"></div>
<div class="picker-bar"><span class="muted" data-mcount></span></div>
<div class="vlist picker-list" data-mlist></div>
<div class="field"><span class="field-label">${esc(t('artists.mergeName'))}</span><div data-mname></div></div>`;
const listEl = body.querySelector('[data-mlist]');
const countEl = body.querySelector('[data-mcount]');
const searchEl = body.querySelector('[data-msearch]');
/* Портал: меню уходит в <dialog>, иначе его режет .modal-body. */
const nameSel = createSelect({
label: t('artists.mergeName'),
options: [{ value: base.name, label: base.name }],
value: base.name,
portal: true,
});
body.querySelector('[data-mname]').appendChild(nameSel.el);
body.querySelector('[data-base]').textContent = t('artists.mergeBase', { name: base.name });
let filtered = candidates.slice();
const pv = new VirtualList(listEl, g => rowFor(g, selected.has(g.key)), { rowH: 64, keyOf: g => g.key });
/* ---------- ленивые аватары видимых строк ---------- */
function paintOne(key, url) {
const el = listEl.querySelector(`[data-mcover="${cssEscape(key)}"]`);
if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
}
/* Первый найденный аватар участников — общий резолвер сервиса. */
async function avatarOf(g) {
const found = await artistAvatarService.resolveGroup(groupNames(g), { count: 1 });
return found[0] ? found[0].url : null;
}
function paintAvatars(items) {
for (const g of items) {
const hit = avCache.get(g.key);
if (hit !== undefined) { if (hit) paintOne(g.key, hit); continue; }
if (avPending.has(g.key)) continue;
avPending.add(g.key);
avatarOf(g).then(url => {
avPending.delete(g.key);
avCache.set(g.key, url || null);
if (alive && url) paintOne(g.key, url);
}).catch(e => {
avPending.delete(g.key);
avCache.set(g.key, null);
console.warn('[MergeDialog] avatar:', g.name, e && e.message);
});
}
}
pv.onPaint = paintAvatars;
/* ---------- селект отображаемого имени ---------- */
function rebuildNames() {
const prev = nameSel.value || base.name;
const seen = new Set();
const names = [];
const push = n => {
const k = artistKey(n);
if (!k || seen.has(k)) return;
seen.add(k); names.push(n);
};
groupNames(base).forEach(push);
for (const key of selected) {
const g = byKey.get(key);
if (g) groupNames(g).forEach(push);
}
nameSel.setOptions(
names.map(n => ({ value: n, label: n })),
seen.has(artistKey(prev)) ? prev : base.name
);
}
const syncBar = () => { countEl.textContent = t('artists.mergeSelected', { n: selected.size }); };
/* ---------- выделение (единый контроллер списков) ---------- */
const pl = createTrackList(listEl, {
rowSel: '.picker-row',
idAttr: 'data-mkey',
moreSel: null,
onActivate: key => {
if (!key || busy) return;
if (selected.has(key)) selected.delete(key); else selected.add(key);
pv.update();
syncBar();
rebuildNames();
},
});
function compute() {
const q = searchEl.value;
filtered = candidates.filter(g => matchesQuery(q, g.name, groupNames(g).join(' '), g.description || ''));
pv.setItems(filtered);
syncBar();
}
searchEl.addEventListener('input', debounce(compute, 180));
const dispose = () => {
if (disposed) return;
disposed = true;
alive = false;
pl.destroy();
pv.destroy();
try { nameSel.destroy(); } catch (e) { console.warn('[MergeDialog] select destroy', e && e.message); }
avCache.clear();
avPending.clear();
};
const modal = openModal({
title: t('artists.mergeTitle'),
body,
wide: true,
actions: [
{ label: t('common.cancel'), kind: 'ghost', onClick: close => { dispose(); close(); } },
{
label: t('artists.mergeConfirm'), kind: 'primary', onClick: async close => {
if (busy) return;
if (!selected.size) { toast(t('artists.mergeNone'), 'warning'); return; }
busy = true;
const keys = [...keysOf(base)];
for (const key of selected) {
const g = byKey.get(key);
if (g) keys.push(...keysOf(g));
}
const displayName = nameSel.value || base.name;
try {
const group = await mergeService.merge(keys, displayName);
if (!group) {
busy = false;
console.warn('[MergeDialog] merge вернул null (ключей < 2):', keys);
toast(t('artists.mergeFail'), 'error');
return;
}
dispose();
close();
toast(t('artists.mergeDone', { name: group.name }), 'success');
try { onMerged(group); } catch (e) { console.warn('[MergeDialog] onMerged', e && e.message); }
} catch (e) {
busy = false;
console.error('[MergeDialog] объединение не удалось', e);
toast(t('artists.mergeFail'), 'error');
}
},
},
],
onClose: dispose,
});
rebuildNames();
compute();
console.log('[MergeDialog] открыт:', base.name, '· кандидатов:', candidates.length);
return modal;
}
/**
* Разъединение объединённого профиля: danger-confirm → unmerge.
* Теги файлов не меняются; состав профилей снова решают теги.
*/
export async function confirmUnmerge(group, { onDone = () => {} } = {}) {
if (!group || !group.merged) return false;
const names = (group.names && group.names.length ? group.names : [group.name]).join(', ');
const ok = await confirmDialog({
title: t('artists.unmergeTitle'),
text: t('artists.unmergeText', { name: group.name, names }),
confirmLabel: t('artists.unmerge'),
danger: true,
});
if (!ok) return false;
try {
const removed = await mergeService.unmerge(group.mergeId || group.key);
if (!removed) {
console.warn('[MergeDialog] группа для разъединения не найдена:', group.name);
toast(t('artists.unmergeFail'), 'error');
return false;
}
toast(t('artists.unmergeDone'), 'success');
try { onDone(removed); } catch (e) { console.warn('[MergeDialog] onDone', e && e.message); }
return true;
} catch (e) {
console.error('[MergeDialog] разъединение не удалось', e);
toast(t('artists.unmergeFail'), 'error');
return false;
}
}
// TODO: Future Enhancement — управление всеми группами одним списком
// (переименование группы, исключение участника) поверх того же сервиса.
export default { openMergeDialog, confirmUnmerge };