// js/views/editorView.js
/* ============================================================
ONYX · Редактор тегов — «студийный пульт», без дублей.
· Обложка — ОДНА зона: тап меняет файл, крестик в углу убирает.
· Имя файла показывается ровно один раз — в поле сохранения.
· «Как в библиотеке» — живой WYSIWYG строки списка.
· «В файл будет записано» — реальные строки TPE1/TALB.
· FFmpeg грузится только при сохранении, не при открытии экрана.
НОВОЕ: в режиме «Перезаписать оригинал» имя применяется к САМОМУ
файлу (SAF renameDocument / web copy+delete). Подсказка под полем
имени живая: показывает будущее переименование. После переименования
id трека переносится в индексе/коллекциях/очереди, редактор продолжает
работать с новым треком, играющий плеер пересинхронизируется.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import db from '../utils/db.js';
import player from '../components/player.js';
import fileService from '../services/fileService.js';
import tagService from '../services/tagService.js';
import audioService from '../services/audioService.js';
import { createTagInput } from '../components/tagInput.js';
import {
parseCredits, composeArtist, composeAlbums, creditsHtml, creditsText,
buildIndexes, suggestArtists, suggestAlbums, collabsFor
} from '../utils/credits.js';
import { icon } from '../utils/icons.js';
import { $, esc, fmtBytes, fmtTime, baseName } from '../utils/helpers.js';
import { sanitizeFileName, slugifyName } from '../utils/loader.js';
import { t } from '../utils/strings.js';
import { toast } from '../components/modal.js';

function resolveTrack(ctx) {
const id = ctx.params.id;
if (id && store.findTrack(id)) return store.findTrack(id);
const file = ctx.query.file;
if (file) return store.get().library.tracks.find(tr => tr.name === file || tr.path === file) || null;
return null;
}

/* Альбомы тем же языком, что и библиотека: разделитель зелёный */
function albumsHtml(list) {
if (!list || !list.length) return '';
return list.map(n => `<span class="credit-name">${esc(n)}</span>`)
.join('<span class="credit-sep"> / </span>');
}

export function mount(outlet, ctx) {
let track = resolveTrack(ctx);
const view = document.createElement('section');
view.className = 'view editor-view';

if (!track) {
view.innerHTML = `<div class="empty"><div class="empty-art">${icon('alert')}</div><div class="empty-title">${esc(t('editor.notFound'))}</div><div class="empty-actions"><button class="btn btn-primary" data-back>${esc(t('error.home'))}</button></div></div>`;
outlet.appendChild(view);
$('[data-back]', view).addEventListener('click', () => router.navigate('/library'));
return () => {};
}

const credits = parseCredits(track);
let artists = credits.artists, featured = credits.featured, albums = credits.albums;
const index = buildIndexes(store.get().library.tracks);
let coverBlob = null, coverPreview = null, removeCover = false, hasOriginal = false;
let mode = 'copy', busy = false, nameDirty = false, dirty = false, alive = true;

const spec = [(track.ext || '').toUpperCase(), fmtBytes(track.size), fmtTime(track.duration)]
.filter(Boolean).join(' · ');

view.innerHTML = `
<header class="editor-head">
<button class="icon-btn" data-back aria-label="${esc(t('editor.back'))}">${icon('back')}</button>
<div class="grow"><h1 class="view-title">${esc(t('editor.title'))}</h1><div class="view-sub">${esc(spec)}</div></div>
<span class="engine-pill" data-engine>${icon('info')}<span>Загрузится при сохранении</span></span>
</header>
<div class="view-scroll editor-scroll">
<div class="card editor-hero">
<div class="editor-cover-zone" data-drop role="button" tabindex="0" aria-label="${esc(t('editor.pickCover'))}">
<div class="editor-cover-ph" data-cover-ph>${icon('music')}</div>
<img data-cover-img class="hidden" alt="">
<div class="editor-cover-hint">${icon('edit')}<span data-cover-action>${esc(t('editor.pickCover'))}</span></div>
<button type="button" class="editor-cover-clear hidden" data-remove-cover aria-label="${esc(t('editor.removeCover'))}" title="${esc(t('editor.removeCover'))}">${icon('trash')}</button>
</div>
<input type="file" accept="image/*" data-cover-input class="hidden">
<div class="editor-hero-side">
<span class="editor-live-label">${esc(t('editor.live'))}</span>
<div class="editor-preview-row">
<span class="editor-preview-cover" data-live-cover>${icon('music')}</span>
<div class="track-meta">
<div class="track-title" data-live-title></div>
<div class="track-artist" data-live-artist></div>
</div>
<span class="track-dur" data-live-dur></span>
</div>
<div class="editor-cover-note" data-cover-note></div>
</div>
</div>
<div class="card editor-card">
<div class="editor-card-head">${icon('tag')}<span>${esc(t('editor.tags'))}</span><span class="editor-step">01</span></div>
<div class="editor-fields">
<label class="field"><span class="field-label">${esc(t('details.title'))}</span>
<input class="input" data-title value="${esc(track.title || '')}"></label>
<label class="field"><span class="field-label">${esc(t('details.year'))}</span>
<input class="input" data-year inputmode="numeric" maxlength="4" value="${esc(track.year || '')}"></label>
</div>
</div>
<div class="card editor-card">
<div class="editor-card-head">${icon('user')}<span>${esc(t('editor.credits'))}</span>
<span class="editor-legend"><i class="lg-main"></i><i class="lg-feat"></i><i class="lg-album"></i></span>
<span class="editor-step">02</span></div>
<div class="editor-credits">
<div class="field">
<span class="field-label">${esc(t('editor.artists'))}</span>
<div data-artists></div>
<span class="form-hint muted">${esc(t('editor.artistHint'))}</span>
</div>
<div class="field">
<span class="field-label">${esc(t('editor.featured'))}</span>
<div data-featured></div>
</div>
<div class="field hidden" data-collabs-field>
<span class="field-label">${esc(t('editor.collabs'))}</span>
<div class="editor-collabs" data-collabs></div>
<span class="form-hint muted">${esc(t('editor.collabsHint'))}</span>
</div>
<div class="field">
<span class="field-label">${esc(t('editor.albums'))}</span>
<div data-albums></div>
<span class="form-hint muted">${esc(t('editor.albumHint'))}</span>
</div>
<div class="editor-preview">
${icon('tag')}
<div class="grow">
<div class="editor-preview-title">${esc(t('editor.preview'))}</div>
<div class="tagline"><span class="tagframe">TPE1</span><span class="tagval" data-preview-artist></span></div>
<div class="tagline" data-album-line><span class="tagframe">TALB</span><span class="tagval" data-preview-album></span></div>
</div>
</div>
</div>
</div>
<div class="card editor-card">
<div class="editor-card-head">${icon('download')}<span>${esc(t('editor.save'))}</span><span class="editor-step">03</span></div>
<div class="mode-cards" data-mode>
<button type="button" class="mode-card" data-mode-v="overwrite">
${icon('edit')}
<span class="mode-card-body"><b>${esc(t('editor.overwrite'))}</b><span>${esc(t('editor.overwriteDesc'))}</span></span>
</button>
<button type="button" class="mode-card is-active" data-mode-v="copy">
${icon('download')}
<span class="mode-card-body"><b>${esc(t('editor.copy'))}</b><span>${esc(t('editor.copyDesc'))}</span></span>
</button>
</div>
<div class="field editor-name-field">
<span class="field-label">${esc(t('editor.fileName'))}</span>
<div class="editor-name-row">
<input class="input mono" data-name>
<button class="icon-btn" data-name-sync title="${esc(t('editor.nameSync'))}" aria-label="${esc(t('editor.nameSync'))}">${icon('refresh')}</button>
</div>
<span class="form-hint muted" data-name-hint>${esc(t('editor.nameAuto'))}</span>
</div>
<div class="editor-progress hidden" data-progress>
<div class="scan-banner-top"><span class="loader-squares"><i></i><i></i><i></i></span><span data-progress-label>${esc(t('editor.processing'))}</span><span class="num" data-progress-num>0%</span></div>
<div class="scan-bar"><i data-progress-bar></i></div>
</div>
</div>
</div>
<div class="editor-bar">
<span class="dirty-chip hidden" data-dirty>${icon('alert')}<span>${esc(t('editor.dirty'))}</span></span>
<button class="btn btn-ghost" data-cancel>${esc(t('common.cancel'))}</button>
<button class="btn btn-primary" data-save>${icon('check')}<span>${esc(t('common.save'))}</span></button>
</div>`;
outlet.appendChild(view);

const titleInput = $('[data-title]', view), yearInput = $('[data-year]', view), nameInput = $('[data-name]', view);
const coverZone = $('[data-drop]', view), coverImg = $('[data-cover-img]', view), coverPh = $('[data-cover-ph]', view);
const coverAction = $('[data-cover-action]', view), coverClear = $('[data-remove-cover]', view), coverNote = $('[data-cover-note]', view);
const liveCover = $('[data-live-cover]', view), liveTitle = $('[data-live-title]', view), liveArtist = $('[data-live-artist]', view), liveDur = $('[data-live-dur]', view);
const nameHint = $('[data-name-hint]', view), dirtyChip = $('[data-dirty]', view), engineEl = $('[data-engine]', view);
const progressEl = $('[data-progress]', view), progressBar = $('[data-progress-bar]', view),
progressNum = $('[data-progress-num]', view), progressLabel = $('[data-progress-label]', view);
const previewArtist = $('[data-preview-artist]', view), previewAlbum = $('[data-preview-album]', view), albumLine = $('[data-album-line]', view);
const collabsField = $('[data-collabs-field]', view), collabsBox = $('[data-collabs]', view);
const saveBtn = $('[data-save]', view);

function goBack() {
if (history.length > 1) history.back();
else router.navigate('/library');
}
function markDirty() { dirty = true; dirtyChip.classList.remove('hidden'); }
function markClean() { dirty = false; dirtyChip.classList.add('hidden'); }

function autoName() {
const base = slugifyName(titleInput.value.trim() || track.title || baseName(track.name));
return sanitizeFileName(base + '.' + track.ext);
}
function refreshNameHint() {
const desired = sanitizeFileName(nameInput.value || autoName());
if (mode === 'overwrite') {
nameHint.textContent = desired !== track.name
? t('editor.nameWillRename', { from: track.name, to: desired })
: t('editor.nameSame');
} else {
nameHint.textContent = nameDirty ? t('editor.nameManual') : t('editor.nameAuto');
}
}
function syncName(force = false) {
if (!nameDirty || force) { nameInput.value = autoName(); }
refreshNameHint();
}

/* --- Обложка: одна зона, одно действие --- */
function setCoverVisual(url) {
if (url) {
coverImg.src = url;
coverImg.classList.remove('hidden');
coverPh.classList.add('hidden');
coverZone.classList.add('has-image');
liveCover.innerHTML = `<img src="${url}" alt="">`;
} else {
coverImg.classList.add('hidden');
coverImg.removeAttribute('src');
coverPh.classList.remove('hidden');
coverZone.classList.remove('has-image');
liveCover.innerHTML = icon('music');
}
}
function refreshCover() {
const st = removeCover ? 'removed' : coverBlob ? 'new' : hasOriginal ? 'file' : 'none';
coverClear.classList.toggle('hidden', st === 'none' || st === 'removed');
coverAction.textContent = (st === 'new' || st === 'file') ? 'Заменить' : t('editor.pickCover');
const label = {
new: 'новая · ' + fmtBytes(coverBlob ? coverBlob.size : 0),
removed: 'будет удалена',
file: 'из файла',
none: 'нет'
}[st];
coverNote.textContent = t('editor.cover') + ': ' + label;
coverNote.classList.toggle('is-ok', st === 'new');
coverNote.classList.toggle('is-warn', st === 'removed');
}
function applyCover(f) {
if (!f || !String(f.type || '').startsWith('image/')) return;
coverBlob = f; removeCover = false;
if (coverPreview) URL.revokeObjectURL(coverPreview);
coverPreview = URL.createObjectURL(f);
setCoverVisual(coverPreview);
refreshCover(); markDirty();
}
coverZone.addEventListener('click', e => {
if (e.target.closest('[data-remove-cover]')) return;
$('[data-cover-input]', view).click();
});
coverZone.addEventListener('keydown', e => {
if (e.target !== coverZone) return;
if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('[data-cover-input]', view).click(); }
});
coverZone.addEventListener('dragover', e => { e.preventDefault(); coverZone.classList.add('is-dragover'); });
coverZone.addEventListener('dragleave', () => coverZone.classList.remove('is-dragover'));
coverZone.addEventListener('drop', e => {
e.preventDefault(); coverZone.classList.remove('is-dragover');
applyCover(e.dataTransfer.files && e.dataTransfer.files[0]);
});
coverClear.addEventListener('click', e => {
e.preventDefault(); e.stopPropagation();
coverBlob = null; removeCover = true;
if (coverPreview) { URL.revokeObjectURL(coverPreview); coverPreview = null; }
setCoverVisual(null);
refreshCover(); markDirty();
});
$('[data-cover-input]', view).addEventListener('change', e => {
applyCover(e.target.files && e.target.files[0]);
e.target.value = '';
});

/* --- Живой предпросмотр + строки для записи в файл --- */
function refreshLive() {
liveTitle.textContent = titleInput.value.trim() || track.title || track.name;
const model = { artists, featured, albums };
liveArtist.innerHTML = creditsHtml(model, { album: true });
liveArtist.title = creditsText(model, { album: true });
liveDur.textContent = fmtTime(track.duration);
previewArtist.innerHTML = creditsHtml({ artists, featured });
previewAlbum.innerHTML = albumsHtml(albums);
albumLine.classList.toggle('hidden', !albums.length);
}
function refreshCollabs() {
const list = collabsFor(index, artists, [...artists, ...featured]);
collabsField.classList.toggle('hidden', !list.length || !artists.length);
collabsBox.innerHTML = list.map(c => `
<button type="button" class="collab-add" data-collab="${esc(c.name)}">${icon('plus')}<span>${esc(c.name)}</span><span class="chip-n">${c.count}</span></button>`).join('');
}

const artistsInput = createTagInput({
placeholder: t('editor.artistPh'), values: artists, kind: 'main',
suggest: (q, vals) => suggestArtists(index, q, vals),
onChange: v => {
artists = v;
featured = featured.filter(n => !v.some(x => x.toLowerCase() === n.toLowerCase()));
featuredInput.setValues(featured);
refreshLive(); refreshCollabs(); markDirty();
}
});
const featuredInput = createTagInput({
placeholder: t('editor.featuredPh'), values: featured, kind: 'feat',
suggest: (q, vals) => suggestArtists(index, q, [...vals, ...artists]),
onChange: v => {
featured = v;
artists = artists.filter(n => !v.some(x => x.toLowerCase() === n.toLowerCase()));
artistsInput.setValues(artists);
refreshLive(); refreshCollabs(); markDirty();
}
});
const albumsInput = createTagInput({
placeholder: t('editor.albumPh'), values: albums, kind: 'album',
suggest: (q, vals) => suggestAlbums(index, q, vals),
onChange: v => { albums = v; refreshLive(); markDirty(); }
});
$('[data-artists]', view).appendChild(artistsInput.el);
$('[data-featured]', view).appendChild(featuredInput.el);
$('[data-albums]', view).appendChild(albumsInput.el);

collabsBox.addEventListener('click', e => {
const b = e.target.closest('[data-collab]');
if (b) { featuredInput.add(b.dataset.collab); refreshCollabs(); }
});
titleInput.addEventListener('input', () => { syncName(); refreshLive(); markDirty(); });
yearInput.addEventListener('input', markDirty);
nameInput.addEventListener('input', () => { nameDirty = true; refreshNameHint(); markDirty(); });
$('[data-name-sync]', view).addEventListener('click', () => { nameDirty = false; syncName(true); markDirty(); });
$('[data-mode]', view).addEventListener('click', e => {
const b = e.target.closest('[data-mode-v]'); if (!b) return;
mode = b.dataset.modeV;
view.querySelectorAll('[data-mode-v]').forEach(x => x.classList.toggle('is-active', x === b));
refreshNameHint();
});

syncName(true);
refreshLive(); refreshCollabs(); refreshCover();
tagService.ensureCover(track).then(url => {
if (!alive) return;
hasOriginal = !!url;
if (url && !coverPreview && !removeCover) setCoverVisual(url);
refreshCover();
}).catch(() => {});

function setProgress(p) {
if (!alive) return;
progressEl.classList.remove('hidden');
const pct = Math.round(p * 100);
progressBar.style.width = pct + '%';
progressNum.textContent = pct + '%';
}
function setEngine(state, text) {
if (!alive) return;
engineEl.classList.toggle('ok', state === 'ok');
engineEl.classList.toggle('warn', state === 'warn');
engineEl.innerHTML = `${icon(state === 'ok' ? 'check' : state === 'warn' ? 'alert' : 'info')}<span>${esc(text)}</span>`;
}

$('[data-back]', view).addEventListener('click', goBack);
$('[data-cancel]', view).addEventListener('click', goBack);

saveBtn.addEventListener('click', async () => {
if (busy) return;
busy = true; saveBtn.disabled = true;
let stage = 'read';
try {
const tags = {
title: titleInput.value.trim(),
year: yearInput.value.trim(),
artists, featured, albums,
artist: composeArtist(artists, featured),
album: composeAlbums(albums),
genre: track.genre || ''
};
console.log('[Editor] save: старт', { id: track.id, ext: track.ext, mode, name: track.name });
console.log('[Editor] save credits', tags);

// Обложка: новая / удалить / сохранить существующую (иначе -map 0:a вырежет её).
let cover = removeCover ? null : coverBlob;
if (!cover && !removeCover) {
try {
if (!track.coverKey) await tagService.ensureCover(track);
if (track.coverKey) {
const rec = await db.covers.get(track.coverKey);
if (rec && rec.blob) {
cover = rec.blob;
console.log('[Editor] обложка не менялась — сохраняю существующую (' + rec.blob.size + ' Б)');
}
}
} catch (e) { console.warn('[Editor] текущая обложка недоступна', e && e.message); }
}

if (!audioService.isReady()) {
setEngine('idle', t('editor.engineLoading'));
progressLabel.textContent = t('editor.engineLoading');
setProgress(0);
try {
await audioService.ensureFFmpeg(p => setProgress(p));
setEngine('ok', t('editor.engineReady'));
} catch (e) {
console.warn('[Editor] FFmpeg недоступен', e && e.message);
setEngine('warn', track.ext === 'mp3' ? t('editor.engineFallback') : t('editor.engineFail'));
}
}

stage = 'write';
progressLabel.textContent = t('editor.stage.read');
setProgress(0);
const result = await tagService.writeTags(track, tags, cover, p => {
if (p > 0 && alive) progressLabel.textContent = t('editor.processing');
setProgress(p);
});
console.log('[Editor] теги записаны, выход ' + result.bytes.byteLength + ' Б');
const blob = audioService.blobFrom(result.bytes, track.ext);
const desiredName = sanitizeFileName(nameInput.value || autoName());

stage = 'save';
progressLabel.textContent = t('editor.stage.save');

if (mode === 'overwrite') {
let overwritten = false;
try {
await fileService.overwrite(track, result.bytes);
overwritten = true;
console.log('[Editor] оригинал перезаписан:', track.name);
toast(t('toast.savedOverwrite'), 'success');
} catch (e) {
if (e && e.code === 'overwriteUnsupported') {
console.warn('[Editor] перезапись недоступна → экспорт копией');
await fileService.exportBlob(desiredName, blob);
toast(t('toast.savedCopyFallback'), 'info');
} else throw e;
}

// Переименование САМОГО файла, если имя отличается.
if (overwritten && desiredName !== track.name) {
stage = 'rename';
try {
const p = store.get().player;
const wasCurrent = p.currentId === track.id;
const wasPlaying = p.playing;
const pos = p.position || 0;
const oldId = track.id;
const next = await fileService.rename(track, desiredName, result.bytes);
track = next;
history.replaceState(null, '', '#/editor/' + next.id);
nameHint.textContent = t('editor.nameApplied', { name: next.name });
toast(t('editor.renameDone', { name: next.name }), 'success');
console.log('[Editor] переименование выполнено:', oldId, '→', next.id);
if (wasCurrent) {
try { await player.playTrack(next.id, { autoplay: wasPlaying, position: pos }); }
catch (e) { console.warn('[Editor] resync плеера после переименования', e && e.message); }
}
} catch (e) {
if (e && e.code === 'renameUnsupported') {
console.warn('[Editor] переименование недоступно для источника');
toast(t('toast.renameUnsupported'), 'warning');
} else {
console.error('[Editor] rename', e);
toast(t('toast.renameFail'), 'warning');
}
}
}
} else {
let local = false;
if (track.source === 'native') {
try {
await fileService.saveToFolder(desiredName, blob);
local = true;
console.log('[Editor] сохранено в папку:', desiredName);
} catch (e) { console.warn('[Editor] saveToFolder → Share fallback', e && e.message); }
}
if (!local) {
await fileService.exportBlob(desiredName, blob);
console.log('[Editor] экспорт через Share/скачивание:', desiredName);
}
toast(t('toast.savedCopy'), 'success');
if (local) fileService.rescan().catch(e => console.warn('[Editor] rescan после сохранения', e));
}
if (result.warning === 'coverSkipped') toast(t('toast.coverSkipped'), 'warning');
setProgress(1);
markClean();
} catch (e) {
console.error('[Editor] save (этап ' + stage + ')', e);
if (e && e.code === 'needRescan') toast(t('player.needRescan'), 'warning');
else if (e && e.code === 'tooLarge') toast(t('toast.tooLarge'), 'error');
else toast(t('toast.saveFail'), 'error');
} finally {
busy = false;
if (alive) saveBtn.disabled = false;
}
});

return () => {
alive = false;
if (coverPreview) URL.revokeObjectURL(coverPreview);
artistsInput.destroy(); featuredInput.destroy(); albumsInput.destroy();
};
}