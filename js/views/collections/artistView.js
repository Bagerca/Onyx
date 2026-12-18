// js/views/collections/artistView.js
/* ============================================================
ONYX · Профиль исполнителя (#/artists/:key).
Производная «коллекция»: состав = треки, где артист автор ИЛИ
фитующий (parseCredits). Не персистится — правка тегов мгновенно
меняет профиль.
ГЕРОЙ v2: арт (квадрат со скруглением, БЕЗ задней пластины —
.col-hero-art.is-artist) → титул → роли → пилюля имени файла →
чипы с иконками → действия.
АВАТАР: artistAvatarService тянет картинку, названную именем
артиста, из папки музыки. Пока файла нет — пунктирный аватар и
пилюля «CG5.jpg»: тап по любому из них КОПИРУЕТ ожидаемое имя
файла, тост объясняет, куда его положить. Фон запекается из
аватара (если есть), иначе из обложки трека — общий конвейер.
Список — канон библиотеки (trackRow + createTrackList inline-eq).
НОВОЕ: провайдер «найти играющий трек» (services/locateService).
Если трека нет у этого артиста — возвращаем false, сервис сам
уводит в библиотеку и показывает строку там.
============================================================ */
import store from '../../store.js';
import router from '../../router.js';
import player from '../../components/player.js';
import collectionService from '../../services/collectionService.js';
import artistAvatarService from '../../services/artistAvatarService.js';
import locateService from '../../services/locateService.js';
import VirtualList from '../../components/virtualList.js';
import { trackRow } from '../../components/trackCard.js';
import { createTrackList } from '../../components/trackList.js';
import { createCoverLoader } from '../../components/coverLoader.js';
import { createBackdropLayers } from '../../components/backdropLayers.js';
import { openTrackMenu } from '../../components/trackMenu.js';
import { renderEmpty } from '../../components/emptyState.js';
import { toast } from '../../components/modal.js';
import { icon } from '../../utils/icons.js';
import { $, esc, debounce, fmtTime, collator, copyText } from '../../utils/helpers.js';
import { t, plural } from '../../utils/strings.js';
import { playCollectionTracks } from './shared.js';

export function mountArtist(outlet, key) {
const group = () => collectionService.artistByKey(key);
if (!group()) {
const el = document.createElement('section');
el.className = 'view';
const box = document.createElement('div');
el.appendChild(box);
renderEmpty(box, {
icon: 'user',
title: t('artists.notFound'),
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
<div class="grow"><div class="col-head-label">${esc(t('artists.label'))}</div></div>
<span class="icon-btn" aria-hidden="true" style="visibility:hidden">${icon('more')}</span>
</header>
<div class="col-hero">
<div class="col-hero-art is-artist">
<button class="col-hero-cover is-artist is-empty" data-cover type="button">${icon('user')}</button>
</div>
<div class="col-hero-info">
<h1 class="col-hero-title" data-name></h1>
<div class="col-hero-artist" data-roles></div>
<button class="col-avatar-file hidden" data-file type="button">${icon('copy')}<span data-file-name></span></button>
<div class="col-meta-chips" data-meta></div>
</div>
<div class="col-hero-actions">
<button class="btn btn-primary col-play" data-play>${icon('play')}<span>${esc(t('collections.play'))}</span></button>
<button class="btn col-side" data-shuffle>${icon('shuffle')}<span class="btn-label">${esc(t('collections.shuffle'))}</span></button>
</div>
</div>
<div class="vlist col-list" data-list></div>
<div class="empty hidden" data-empty></div>`;
outlet.appendChild(view);

const listEl = $('[data-list]', view), emptyEl = $('[data-empty]', view);
const refs = {
cover: $('[data-cover]', view), name: $('[data-name]', view),
roles: $('[data-roles]', view), meta: $('[data-meta]', view), play: $('[data-play]', view),
fileBtn: $('[data-file]', view), fileName: $('[data-file-name]', view),
};

/* ---------- фон: аватар приоритетнее обложки трека ---------- */
const backdrop = createBackdropLayers({
a: $('[data-bd-a]', view),
b: $('[data-bd-b]', view),
root: view,
glowVar: '--col-art-glow',
idOf: g => g.key,
resolve: async g => {
const ak = await artistAvatarService.avatarKey(g);
if (ak) return collectionService.backdropUrl({ ...g, coverKey: ak });
return collectionService.backdropUrl(g);
},
});

/* ---------- ленивые обложки списка (единый конвейер) ---------- */
const covers = createCoverLoader({
onPaint: (tr, url) => {
const el = listEl.querySelector(`[data-id="${CSS.escape(tr.id)}"] [data-cover]`);
if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
}
});
const vlist = new VirtualList(listEl, tr => {
const p = store.get().player;
return trackRow(tr, { url: covers.urlFor(tr), current: p.currentId === tr.id, playing: p.playing });
}, { keyOf: tr => tr.id });
vlist.onPaint = items => covers.load(items);

const list = createTrackList(listEl, {
onActivate: tid => { const g = group(); if (g && tid) player.setQueue(g.trackIds, tid); },
onMore: btn => {
const tr = store.findTrack(btn.dataset.more);
if (tr) openTrackMenu(tr);
},
playing: { mode: 'inline', beforeSel: '.track-dur' },
onCoverError: tid => {
const tr = store.findTrack(tid);
if (!tr) return false;
const ok = covers.retry(tr);
if (ok) console.warn('[Artist] битый URL обложки, перезапрашиваю:', tr.name);
return ok;
},
});

function updatePlayButton() {
const p = store.get().player;
const g = group();
const ids = g ? g.trackIds : [];
const active = !!p.currentId && ids.includes(p.currentId);
const st = active && p.playing ? 'pause' : 'play';
if (st === playState) return;
playState = st;
refs.play.innerHTML = icon(st === 'pause' ? 'pause' : 'play') + `<span>${esc(st === 'pause' ? t('common.pause') : t('collections.play'))}</span>`;
refs.play.classList.toggle('is-playing', st === 'pause');
}

/* ---------- аватар + ожидаемое имя файла ---------- */
async function copyExpected() {
const g = group(); if (!g) return;
const name = artistAvatarService.expectedFileName(g.name);
const ok = await copyText(name);
toast(ok ? t('artists.fileCopied', { name }) : t('artists.copyFail'), ok ? 'success' : 'warning', 6000);
console.log('[Artist] копирование имени файла аватара:', name, ok ? 'ok' : 'fail');
}
refs.cover.addEventListener('click', () => {
if (refs.cover.classList.contains('is-empty')) copyExpected();
});
refs.fileBtn.addEventListener('click', copyExpected);

async function paintAvatar(g, token) {
const expected = artistAvatarService.expectedFileName(g.name);
let av = null;
try { av = await artistAvatarService.resolve(g); }
catch (e) { console.warn('[Artist] аватар:', e && e.message); }
if (!alive || token !== coverToken) return;
if (av) {
refs.cover.innerHTML = `<img src="${av.url}" alt="">`;
refs.cover.classList.remove('is-empty');
refs.cover.title = t('artists.avatarFromFile', { name: expected });
refs.cover.setAttribute('aria-label', t('artists.avatarFromFile', { name: expected }));
refs.fileBtn.classList.add('hidden');
} else {
refs.cover.innerHTML = icon('user') + `<span class="col-cover-copy">${icon('copy')}</span>`;
refs.cover.classList.add('is-empty');
refs.cover.title = t('artists.copyHint');
refs.cover.setAttribute('aria-label', t('artists.copyHint'));
refs.fileName.textContent = expected;
refs.fileBtn.title = t('artists.copyHint');
refs.fileBtn.classList.remove('hidden');
}
}

async function render() {
if (!alive) return;
const g = group();
if (!g) { router.navigate('/collections'); return; }
const tracks = collectionService.tracksOf(g).slice().sort((a, b) => collator.compare(a.title, b.title));
refs.name.textContent = g.name;
refs.roles.textContent = t('artists.roles', { main: g.mainCount, feat: g.featCount });
refs.meta.innerHTML = [
['music', `${g.count} ${plural('tracks', g.count)}`],
['clock', fmtTime(g.duration)],
['disc', `${g.albumCount} ${plural('albums', g.albumCount)}`],
].map(([ic, text]) => `<span class="col-meta-chip">${icon(ic)}<span>${esc(text)}</span></span>`).join('');
const token = ++coverToken;
paintAvatar(g, token);
backdrop.update(g);
vlist.setItems(tracks);
const showEmpty = tracks.length === 0;
listEl.classList.toggle('hidden', showEmpty);
emptyEl.classList.toggle('hidden', !showEmpty);
if (showEmpty) {
renderEmpty(emptyEl, { icon: 'user', title: t('artists.emptyTitle'), text: t('artists.emptyText') });
}
updatePlayButton();
list.refresh();
}
const renderDebounced = debounce(render, 150);

$('[data-back]', view).addEventListener('click', () => router.back('/collections'));
refs.play.addEventListener('click', () => {
const p = store.get().player;
const g = group();
if (g && p.currentId && g.trackIds.includes(p.currentId)) player.playPause();
else playCollectionTracks(group());
});
$('[data-shuffle]', view).addEventListener('click', () => playCollectionTracks(group(), { shuffle: true }));

/* ---------- «Найти играющий трек» внутри профиля артиста ---------- */
function locate(trackId) {
if (!trackId || !alive) return false;
const g = group();
if (!g) return false;
const tracks = collectionService.tracksOf(g).slice().sort((a, b) => collator.compare(a.title, b.title));
const idx = tracks.findIndex(tr => tr.id === trackId);
if (idx < 0) return false;
vlist.setItems(tracks);
return locateService.revealInList({ listEl, vlist, index: idx, id: trackId });
}
const unLocate = locateService.registerProvider(locate);

const un1 = store.subscribe(['library'], renderDebounced, s => [s.library.tracks]);
const un2 = store.subscribe(['player'], updatePlayButton, s => [s.player.currentId, s.player.playing]);
render();
console.log('[Artist] профиль открыт:', key);

// TODO: Future Enhancement — топ-коллаборации артиста чипами (cooc из credits).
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

export default { mountArtist };