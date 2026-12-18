// js/views/collections/detailView.js
/* ============================================================
ONYX · Коллекции: деталь альбома.
ГЕРОЙ: арт-стопка с цветным отражением → титул → исполнители →
чипы с иконками → действия (play-пилюля + квадратные вторичные).
Мобайл — центральная колонка, десктоп — арт слева (CSS grid).
ЧИПЫ: только «треки» и «длительность».
ФОН: общий контроллер components/backdropLayers.js + конвейер
collectionService.backdropUrl (тот же, что у плеера).
Строка — trackCard.collectionRow (та же, что в профиле артиста),
поведение — trackList (slot), обложки — coverLoader, меню строки
на общих trackActions, пикер — ./picker.js.
ПЕРЕТАСКИВАНИЕ вынесено в общий collections/rowOrder.js: альбом
и профиль исполнителя двигают строки одним кодом, различается
только приёмник порядка (reorder / reorderArtist).
Провайдер «найти играющий трек» (services/locateService): если
трека нет в этой коллекции — false, сервис уводит в библиотеку.
НОВОЕ (адаптивная тема Onyx Adaptive): акцент экрана берётся от
ГЛАВНОЙ КАРТИНКИ альбома (обложка коллекции, иначе обложка
трека-носителя) — доминанта через utils/backdrop.dominantColor,
палитра через utils/accentPalette на корне .col-detail.
Результат кэшируется по coverKey (модульный кэш — повторный заход
мгновенный), гонки гасятся токеном, тема/режим ловятся
MutationObserver за data-theme/data-mode. Аура --col-art-glow
остаётся как была (её ведёт backdropLayers).
============================================================ */
import store from '../../store.js';
import router from '../../router.js';
import player from '../../components/player.js';
import collectionService from '../../services/collectionService.js';
import locateService from '../../services/locateService.js';
import VirtualList from '../../components/virtualList.js';
import { collectionRow } from '../../components/trackCard.js';
import { createTrackList } from '../../components/trackList.js';
import { createCoverLoader } from '../../components/coverLoader.js';
import { createBackdropLayers } from '../../components/backdropLayers.js';
import { trackActions } from '../../components/trackMenu.js';
import { renderEmpty } from '../../components/emptyState.js';
import { sheetMenu, confirmDialog, toast } from '../../components/modal.js';
import { openCollectionForm } from '../../components/collectionPicker.js';
import { icon } from '../../utils/icons.js';
import { $, esc, debounce, fmtTime } from '../../utils/helpers.js';
import { dominantColor } from '../../utils/backdrop.js';
import { parseColor } from '../../utils/color.js';
import { buildPalette, applyAccentVars, rgbToHex } from '../../utils/accentPalette.js';
import { ADAPTIVE_THEME_ID } from '../../themes.js';
import { t, plural } from '../../utils/strings.js';
import { artistLabel, playCollectionTracks } from './shared.js';
import { openTrackPicker } from './picker.js';
import { createRowOrder } from './rowOrder.js';
/* Кэш доминанты: coverKey → hex|null. Один на модуль — повторный
заход в альбом красится мгновенно, без повторного декода арта. */
const albumAccentCache = new Map();
const ACCENT_CACHE_CAP = 120;
function cacheAccent(key, hex) {
if (!key) return;
albumAccentCache.set(key, hex);
while (albumAccentCache.size > ACCENT_CACHE_CAP) {
albumAccentCache.delete(albumAccentCache.keys().next().value);
}
}
export function mountDetail(outlet, id) {
const col = () => collectionService.get(id);
if (!col()) {
const el = document.createElement('section');
el.className = 'view';
const box = document.createElement('div');
el.appendChild(box);
renderEmpty(box, {
icon: 'alert',
title: t('collections.notFound'),
actions: [{ label: t('collections.title'), kind: 'primary', onClick: () => router.navigate('/collections') }],
});
outlet.appendChild(el);
return () => {};
}
let alive = true, coverToken = 0, playState = '';
let accentToken = 0;
const view = document.createElement('section');
view.className = 'view col-detail';
view.innerHTML = `
<div class="col-backdrop" aria-hidden="true">
<img data-bd-a alt=""><img data-bd-b alt="">
<i class="col-backdrop-aurora"></i><i class="col-backdrop-dim"></i>
</div>
<header class="view-head col-head">
<button class="icon-btn" data-back aria-label="${esc(t('editor.back'))}">${icon('back')}</button>
<div class="grow"><div class="col-head-label">${esc(t('collections.detail'))}</div></div>
<button class="icon-btn" data-menu aria-label="${esc(t('menu.details'))}">${icon('more')}</button>
</header>
<div class="col-hero">
<div class="col-hero-art">
<div class="col-hero-cover" data-cover>${icon('disc')}</div>
</div>
<div class="col-hero-info">
<h1 class="col-hero-title" data-name></h1>
<div class="col-hero-artist" data-artist></div>
<div class="col-meta-chips" data-meta></div>
</div>
<div class="col-hero-actions">
<button class="btn btn-primary col-play" data-play>${icon('play')}<span>${esc(t('collections.play'))}</span></button>
<button class="btn col-side" data-shuffle>${icon('shuffle')}<span class="btn-label">${esc(t('collections.shuffle'))}</span></button>
<button class="btn col-side" data-add>${icon('plus')}<span class="btn-label">${esc(t('collections.addTracks'))}</span></button>
</div>
</div>
<div class="vlist col-list" data-list></div>
<div class="empty hidden" data-empty></div>`;
outlet.appendChild(view);
const listEl = $('[data-list]', view), emptyEl = $('[data-empty]', view);
const refs = {
cover: $('[data-cover]', view), name: $('[data-name]', view),
artist: $('[data-artist]', view), meta: $('[data-meta]', view), play: $('[data-play]', view)
};
/* ---------- фон: общий контроллер + общий конвейер ---------- */
const backdrop = createBackdropLayers({
a: $('[data-bd-a]', view),
b: $('[data-bd-b]', view),
root: view,
glowVar: '--col-art-glow',
idOf: c => c.id,
resolve: c => collectionService.backdropUrl(c),
});
/* ---------- адаптивная тема: акцент от главной картинки ---------- */
const resolvedMode = () => (document.documentElement.dataset.mode === 'light' ? 'light' : 'dark');
async function applyAlbumAccent(c) {
const mine = ++accentToken;
const st = store.get().settings;
if (!c || st.theme !== ADAPTIVE_THEME_ID) { applyAccentVars(view, null); return; }
const { coverTrack } = collectionService.totals(c);
const key = c.coverKey || (coverTrack && coverTrack.coverKey) || null;
const mode = resolvedMode();
const paint = hex => {
if (!alive || mine !== accentToken) return;
applyAccentVars(view, hex ? buildPalette(hex, mode) : null);
};
if (key && albumAccentCache.has(key)) { paint(albumAccentCache.get(key)); return; }
let url = null;
try { url = await collectionService.coverUrl(c); }
catch (e) { console.warn('[Collections] обложка для акцента:', e && e.message); }
if (!alive || mine !== accentToken) return;
if (!url) { paint(null); return; }   // нет арта — честный нейтральный
let hex = null;
try {
const css = await dominantColor(url);
hex = css ? rgbToHex(parseColor(css)) : null;
} catch (e) { console.warn('[Collections] доминанта обложки:', e && e.message); }
if (!alive || mine !== accentToken) return;
cacheAccent(key, hex);
paint(hex);
}
let accentMo = null;
try {
accentMo = new MutationObserver(() => { applyAlbumAccent(col()); });
accentMo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode', 'data-theme'] });
} catch (e) { console.warn('[Collections] accent observer:', e && e.message); }
/* ---------- ленивые обложки (единый конвейер) ---------- */
const covers = createCoverLoader({
onPaint: (tr, url) => {
const el = listEl.querySelector(`[data-id="${CSS.escape(tr.id)}"] [data-cover]`);
if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
}
});
const vlist = new VirtualList(listEl, (tr, i) => {
const p = store.get().player;
return collectionRow(tr, {
index: i,
url: covers.urlFor(tr),
current: p.currentId === tr.id,
playing: p.playing,
});
}, { keyOf: tr => tr.id });
vlist.onPaint = items => covers.load(items);
/* ---------- поведение списка (единый контроллер) ---------- */
const list = createTrackList(listEl, {
rowSel: '.col-row',
moreSel: '[data-rmore]',
onActivate: tid => { const c = col(); if (c && tid) player.setQueue(c.trackIds, tid); },
onMore: btn => openRowMenu(Number(btn.dataset.rmore)),
playing: {
mode: 'slot',
slotSel: '[data-num]',
numberOf: row => String(Number(row.dataset.idx) + 1),
},
onCoverError: tid => {
const tr = store.findTrack(tid);
if (!tr) return false;
const ok = covers.retry(tr);
if (ok) console.warn('[Collections] битый URL обложки, перезапрашиваю:', tr.name);
return ok;
},
});
/* ---------- перетаскивание: общий с профилем модуль ---------- */
const rowOrder = createRowOrder(listEl, {
onReorder: async (from, to) => {
await collectionService.reorder(id, from, to);
render();
},
});
function updatePlayButton() {
const p = store.get().player;
const c = col();
const ids = c ? c.trackIds : [];
const active = !!p.currentId && ids.includes(p.currentId);
const st = active && p.playing ? 'pause' : 'play';
if (st === playState) return;
playState = st;
refs.play.innerHTML = icon(st === 'pause' ? 'pause' : 'play') + `<span>${esc(st === 'pause' ? t('common.pause') : t('collections.play'))}</span>`;
refs.play.classList.toggle('is-playing', st === 'pause');
}
function openRowMenu(i) {
const c = col(); if (!c) return;
const tr = store.findTrack(c.trackIds[i]); if (!tr) return;
sheetMenu({
title: tr.title,
items: [
trackActions.playInQueue(tr, c.trackIds),
{ icon: 'arrowUp', label: t('collections.moveUp'), onClick: async () => { await collectionService.move(id, i, -1); render(); } },
{ icon: 'arrowDown', label: t('collections.moveDown'), onClick: async () => { await collectionService.move(id, i, 1); render(); } },
{
icon: 'trash', label: t('collections.removeTrack'), danger: true, onClick: async () => {
await collectionService.removeTracks(id, [tr.id]); render();
toast(t('collections.trackRemoved'), 'info', 6000, { label: t('toast.undo'), onClick: async () => { await collectionService.addTracks(id, [tr.id]); render(); } });
}
}
]
});
}
async function render() {
if (!alive) return;
const c = col(); if (!c) { router.navigate('/collections'); return; }
const tracks = collectionService.tracksOf(c);
const { count, duration } = collectionService.totals(c);
refs.name.textContent = c.name;
refs.artist.textContent = artistLabel(tracks);
refs.meta.innerHTML = [
['music', `${count} ${plural('tracks', count)}`],
['clock', fmtTime(duration)],
].map(([ic, text]) => `<span class="col-meta-chip">${icon(ic)}<span>${esc(text)}</span></span>`).join('');
const token = ++coverToken;
try {
const url = await collectionService.coverUrl(c);
if (!alive || token !== coverToken) return;
refs.cover.innerHTML = url ? `<img src="${url}" alt="">` : icon('disc');
} catch (e) { console.warn('[Collections] cover', e); }
backdrop.update(c);
applyAlbumAccent(c);
vlist.setItems(tracks);
const showEmpty = tracks.length === 0;
listEl.classList.toggle('hidden', showEmpty);
emptyEl.classList.toggle('hidden', !showEmpty);
if (showEmpty) {
renderEmpty(emptyEl, {
icon: 'music',
title: t('collections.emptyTracks'),
text: t('collections.emptyTracksText'),
actions: [{ label: t('collections.addTracks'), icon: 'plus', kind: 'primary', onClick: openPicker }],
});
}
updatePlayButton();
list.refresh();
}
const renderDebounced = debounce(render, 150);
function openPicker() {
const c = col();
openTrackPicker(c, { onAdded: render });
}
$('[data-back]', view).addEventListener('click', () => router.navigate('/collections'));
refs.play.addEventListener('click', () => {
const p = store.get().player;
const c = col();
if (p.currentId && c.trackIds.includes(p.currentId)) player.playPause();
else playCollectionTracks(c);
});
$('[data-shuffle]', view).addEventListener('click', () => playCollectionTracks(col(), { shuffle: true }));
$('[data-add]', view).addEventListener('click', openPicker);
$('[data-menu]', view).addEventListener('click', () => {
const c = col();
sheetMenu({
title: c.name,
items: [
{ icon: 'edit', label: t('collections.edit'), onClick: () => openCollectionForm({ collection: c, onSaved: render }) },
{
icon: 'trash', label: t('collections.delete'), danger: true, onClick: async () => {
const ok = await confirmDialog({ title: t('collections.delete'), text: t('collections.deleteConfirm', { name: c.name }), confirmLabel: t('common.delete'), danger: true });
if (!ok) return;
const removed = await collectionService.remove(id);
router.navigate('/collections');
toast(t('collections.deleted'), 'info', 6000, { label: t('toast.undo'), onClick: () => collectionService.restore(removed) });
}
}
]
});
});
/* ---------- «Найти играющий трек» внутри этой коллекции ---------- */
function locate(trackId) {
if (!trackId || !alive) return false;
const c = col();
if (!c) return false;
const tracks = collectionService.tracksOf(c);
const idx = tracks.findIndex(tr => tr.id === trackId);
if (idx < 0) return false;
vlist.setItems(tracks);
return locateService.revealInList({ listEl, vlist, index: idx, id: trackId });
}
const unLocate = locateService.registerProvider(locate);
const un1 = store.subscribe(['collections', 'library'], renderDebounced,
s => [s.collections, s.library.tracks]);
const un2 = store.subscribe(['player'], updatePlayButton,
s => [s.player.currentId, s.player.playing]);
render();
return () => {
alive = false;
coverToken++;
accentToken++;
if (accentMo) { try { accentMo.disconnect(); } catch (_) { /* noop */ } accentMo = null; }
applyAccentVars(view, null);
unLocate();
un1();
un2();
rowOrder.destroy();
list.destroy();
vlist.destroy();
covers.destroy();
backdrop.destroy();
};
}
export default { mountDetail };