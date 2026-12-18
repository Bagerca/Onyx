// js/views/collections/detailView.js
/* ============================================================
ONYX · Коллекции: деталь альбома.
ГЕРОЙ v2: арт-стопка с цветным отражением → титул → исполнители →
чипы с иконками → действия (play-пилюля + квадратные вторичные).
Мобайл — центральная колонка, десктоп — арт слева (CSS grid).
ЧИПЫ: только «треки» и «длительность». Диапазон годов убран
(yearRange удалён из shared.js как мёртвый код).
ФОН: общий контроллер components/backdropLayers.js + конвейер
collectionService.backdropUrl (тот же, что у плеера).
Строка — trackCard.collectionRow (вид библиотеки), поведение —
trackList (slot), обложки — coverLoader, drag-reorder — специфика
коллекции, меню строки на общих trackActions, пикер — ./picker.js.
НОВОЕ: провайдер «найти играющий трек» (services/locateService).
Если трека нет в этой коллекции — возвращаем false, сервис сам
уводит в библиотеку и показывает строку там.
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
import { t, plural } from '../../utils/strings.js';
import { artistLabel, playCollectionTracks } from './shared.js';
import { openTrackPicker } from './picker.js';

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
const view = document.createElement('section');
view.className = 'view col-detail';
view.innerHTML = `
<div class="col-backdrop" aria-hidden="true">
<img data-bd-a alt=""><img data-bd-b alt="">
<i class="col-backdrop-aurora"></i><i class="col-backdrop-dim"></i>
</div>
<header class="view-head col-head">
<button class="icon-btn" data-back>${icon('back')}</button>
<div class="grow"><div class="col-head-label">${esc(t('collections.detail'))}</div></div>
<button class="icon-btn" data-menu>${icon('more')}</button>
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
/* Годы на странице альбома не показываем — только треки и длительность. */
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

/* --- Drag-reorder: специфика коллекции --- */
let dragFrom = null;
listEl.addEventListener('dragstart', e => { const row = e.target.closest('[data-idx]'); if (!row) return; dragFrom = Number(row.dataset.idx); row.classList.add('is-dragging'); e.dataTransfer.effectAllowed = 'move'; });
listEl.addEventListener('dragend', e => { const row = e.target.closest('[data-idx]'); if (row) row.classList.remove('is-dragging'); listEl.querySelectorAll('.is-dragover').forEach(r => r.classList.remove('is-dragover')); });
listEl.addEventListener('dragover', e => { const row = e.target.closest('[data-idx]'); if (!row || dragFrom == null) return; e.preventDefault(); listEl.querySelectorAll('.is-dragover').forEach(r => r.classList.remove('is-dragover')); row.classList.add('is-dragover'); });
listEl.addEventListener('drop', async e => {
const row = e.target.closest('[data-idx]'); if (!row || dragFrom == null) return;
e.preventDefault();
await collectionService.reorder(id, dragFrom, Number(row.dataset.idx));
dragFrom = null; render();
});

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
/* Список мог ещё не доехать после async-обложки — гарантируем окно. */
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
unLocate();
un1();
un2();
list.destroy();
vlist.destroy();
covers.destroy();
backdrop.destroy();
};
}

export default { mountDetail };