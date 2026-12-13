/* ============================================================
ONYX · Редактор тегов v3 — «студийный пульт».
· Живой предпросмотр строки библиотеки (WYSIWYG).
· Обложка: клик или drag-and-drop.
· Имя файла собирается из названия транслитом (жопа XXL → zhopa-XXL),
ручная правка имени отключает автосинхронизацию, кнопка возвращает.
· Выход назад НЕ запускает трек: history.back() вместо /track/:id.
· Липкая панель действий снизу, индикатор несохранённых изменений.
· Native: «Сохранить как новый» кладёт файл в ту же папку (SAF)
и запускает rescan; Share — fallback. Перезапись оригинала работает
через ScopedStorage.writeFile без перекодирования аудио.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import fileService from '../services/fileService.js';
import tagService from '../services/tagService.js';
import audioService from '../services/audioService.js';
import { createTagInput } from '../components/tagInput.js';
import { parseCredits, composeArtist, composeAlbums, buildIndexes, suggestArtists, suggestAlbums, collabsFor } from '../utils/credits.js';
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

export function mount(outlet, ctx) {
  const track = resolveTrack(ctx);
  const view = document.createElement('section');
  view.className = 'view editor-view';
  if (!track) {
    view.innerHTML = `<div class="empty"><div class="empty-art">${icon('alert')}</div><div class="empty-title">${esc(t('editor.notFound'))}</div><div class="empty-actions"><button class="btn btn-primary" data-back>${esc(t('error.home'))}</button></div></div>`;
    outlet.appendChild(view); $('[data-back]', view).addEventListener('click', () => router.navigate('/library'));
    return () => {};
  }

  const credits = parseCredits(track);
  let artists = credits.artists, featured = credits.featured, albums = credits.albums;
  const index = buildIndexes(store.get().library.tracks);
  let coverBlob = null, coverPreview = null, removeCover = false, mode = 'copy', busy = false;
  let nameDirty = false, dirty = false;

  view.innerHTML = `
<header class="editor-head">
<button class="icon-btn" data-back aria-label="${esc(t('editor.back'))}">${icon('back')}</button>
<div class="grow"><h1 class="view-title">${esc(t('editor.title'))}</h1><div class="view-sub">${esc(track.name)} · ${fmtBytes(track.size)}</div></div>
<span class="engine-pill" data-engine>${icon('info')}<span>${esc(t('editor.engineLoading'))}</span></span>
</header>
<div class="view-scroll editor-scroll">
<div class="card editor-hero">
<div class="editor-cover-zone" data-drop role="button" tabindex="0" aria-label="${esc(t('editor.pickCover'))}">
<div class="editor-cover-ph" data-cover-ph>${icon('music')}</div>
<img data-cover-img class="hidden" alt="">
<div class="editor-cover-hint">${icon('plus')}<span>${esc(t('editor.dropCover'))}</span></div>
</div>
<input type="file" accept="image/*" data-cover-input class="hidden">
<div class="editor-hero-side">
<div class="editor-live">
<span class="editor-live-label">${esc(t('editor.live'))}</span>
<div class="editor-preview-row">
<span class="editor-preview-cover" data-live-cover>${icon('music')}</span>
<div class="track-meta">
<div class="track-title" data-live-title></div>
<div class="track-artist" data-live-artist></div>
</div>
<span class="track-dur" data-live-dur></span>
</div>
</div>
<div class="editor-cover-actions">
<button class="btn btn-s" data-pick-cover>${icon('plus')}<span>${esc(t('editor.pickCover'))}</span></button>
<button class="btn btn-s btn-ghost" data-remove-cover>${icon('trash')}<span>${esc(t('editor.removeCover'))}</span></button>
</div>
<div class="editor-filechip mono" data-filechip></div>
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
<div class="muted">${esc(t('editor.preview'))}</div>
<div><b data-preview-artist></b></div>
<div class="muted" data-preview-album></div>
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
<span class="grow"></span>
<button class="btn btn-ghost" data-cancel>${esc(t('common.cancel'))}</button>
<button class="btn btn-primary" data-save>${icon('check')}<span>${esc(t('common.save'))}</span></button>
</div>`;
  outlet.appendChild(view);

  const titleInput = $('[data-title]', view), yearInput = $('[data-year]', view), nameInput = $('[data-name]', view);
  const coverZone = $('[data-drop]', view), coverImg = $('[data-cover-img]', view), coverPh = $('[data-cover-ph]', view);
  const liveCover = $('[data-live-cover]', view), liveTitle = $('[data-live-title]', view), liveArtist = $('[data-live-artist]', view), liveDur = $('[data-live-dur]', view);
  const filechip = $('[data-filechip]', view), nameHint = $('[data-name-hint]', view), dirtyChip = $('[data-dirty]', view);
  const engineEl = $('[data-engine]', view);
  const progressEl = $('[data-progress]', view), progressBar = $('[data-progress-bar]', view), progressNum = $('[data-progress-num]', view);
  const previewArtist = $('[data-preview-artist]', view), previewAlbum = $('[data-preview-album]', view);
  const collabsField = $('[data-collabs-field]', view), collabsBox = $('[data-collabs]', view);

  /* --- Выход без автозапуска трека --- */
  function goBack() {
    if (history.length > 1) history.back();
    else router.navigate('/library');
  }

  function markDirty() { dirty = true; dirtyChip.classList.remove('hidden'); }
  function markClean() { dirty = false; dirtyChip.classList.add('hidden'); }

  /* --- Имя файла из названия --- */
  function autoName() {
    const base = slugifyName(titleInput.value.trim() || track.title || baseName(track.name));
    return sanitizeFileName(base + '.' + track.ext);
  }
  function syncName(force = false) {
    if (!nameDirty || force) { nameInput.value = autoName(); nameHint.textContent = t('editor.nameAuto'); }
    filechip.textContent = nameInput.value;
  }

  /* --- Живой предпросмотр --- */
  function setCoverVisual(url) {
    if (url) {
      coverImg.src = url; coverImg.classList.remove('hidden'); coverPh.classList.add('hidden');
      liveCover.innerHTML = `<img src="${url}" alt="">`;
    } else {
      coverImg.classList.add('hidden'); coverImg.removeAttribute('src'); coverPh.classList.remove('hidden');
      liveCover.innerHTML = icon('music');
    }
  }
  function refreshLive() {
    liveTitle.textContent = titleInput.value.trim() || track.title || track.name;
    const artistStr = composeArtist(artists, featured);
    const albumStr = composeAlbums(albums);
    liveArtist.textContent = [artistStr || t('library.unknownArtist'), albumStr].filter(Boolean).join(' · ');
    liveDur.textContent = fmtTime(track.duration);
    previewArtist.textContent = artistStr || '—';
    previewAlbum.textContent = albumStr;
    previewAlbum.classList.toggle('hidden', !albums.length);
    filechip.textContent = nameInput.value;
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

  /* --- Обложка: клик + drag-and-drop --- */
  function applyCover(f) {
    coverBlob = f; removeCover = false;
    if (coverPreview) URL.revokeObjectURL(coverPreview);
    coverPreview = URL.createObjectURL(f);
    setCoverVisual(coverPreview); markDirty();
  }
  coverZone.addEventListener('click', () => $('[data-cover-input]', view).click());
  coverZone.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('[data-cover-input]', view).click(); } });
  coverZone.addEventListener('dragover', e => { e.preventDefault(); coverZone.classList.add('is-dragover'); });
  coverZone.addEventListener('dragleave', () => coverZone.classList.remove('is-dragover'));
  coverZone.addEventListener('drop', e => {
    e.preventDefault(); coverZone.classList.remove('is-dragover');
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f && f.type.startsWith('image/')) applyCover(f);
  });
  $('[data-cover-input]', view).addEventListener('change', e => {
    const f = e.target.files && e.target.files[0]; if (f) applyCover(f);
  });
  $('[data-pick-cover]', view).addEventListener('click', () => $('[data-cover-input]', view).click());
  $('[data-remove-cover]', view).addEventListener('click', () => {
    coverBlob = null; removeCover = true;
    if (coverPreview) { URL.revokeObjectURL(coverPreview); coverPreview = null; }
    setCoverVisual(null); markDirty();
  });

  /* --- Поля --- */
  titleInput.addEventListener('input', () => { syncName(); refreshLive(); markDirty(); });
  yearInput.addEventListener('input', markDirty);
  nameInput.addEventListener('input', () => {
    nameDirty = true; nameHint.textContent = t('editor.nameManual');
    filechip.textContent = nameInput.value; markDirty();
  });
  $('[data-name-sync]', view).addEventListener('click', () => { nameDirty = false; syncName(true); refreshLive(); });
  $('[data-mode]', view).addEventListener('click', e => {
    const b = e.target.closest('[data-mode-v]'); if (!b) return;
    mode = b.dataset.modeV;
    view.querySelectorAll('[data-mode-v]').forEach(x => x.classList.toggle('is-active', x === b));
  });

  /* --- Инициализация визуала --- */
  syncName(true);
  refreshLive(); refreshCollabs();
  tagService.coverUrl(track).then(url => { if (url && !coverPreview && !removeCover) setCoverVisual(url); });
  audioService.ensureFFmpeg(p => setProgress(p)).then(() => {
    engineEl.innerHTML = `${icon('check')}<span>${esc(t('editor.engineReady'))}</span>`; engineEl.classList.add('ok');
  }).catch(() => {
    engineEl.innerHTML = `${icon('alert')}<span>${esc(track.ext === 'mp3' ? t('editor.engineFallback') : t('editor.engineFail'))}</span>`; engineEl.classList.add('warn');
  });

  function setProgress(p) { progressEl.classList.remove('hidden'); const pct = Math.round(p * 100); progressBar.style.width = pct + '%'; progressNum.textContent = pct + '%'; }

  $('[data-back]', view).addEventListener('click', goBack);
  $('[data-cancel]', view).addEventListener('click', goBack);
  $('[data-save]', view).addEventListener('click', async () => {
    if (busy) return; busy = true;
    const saveBtn = $('[data-save]', view); saveBtn.disabled = true;
    try {
      const tags = {
        title: titleInput.value.trim(),
        year: yearInput.value.trim(),
        artists, featured, albums,
        artist: composeArtist(artists, featured),
        album: composeAlbums(albums),
        genre: track.genre || ''
      };
      console.log('[Editor] save credits', tags);
      const cover = removeCover ? null : coverBlob;
      setProgress(0);
      const result = await tagService.writeTags(track, tags, cover, p => setProgress(p));
      const blob = audioService.blobFrom(result.bytes, track.ext);
      const newName = sanitizeFileName(nameInput.value || autoName());
      if (mode === 'overwrite') {
        try { await fileService.overwrite(track, result.bytes); toast(t('toast.savedOverwrite'), 'success'); }
        catch (e) {
          if (e && e.code === 'overwriteUnsupported') { await fileService.exportBlob(newName, blob); toast(t('toast.savedCopyFallback'), 'info'); }
          else throw e;
        }
      } else {
        let local = false;
        if (track.source === 'native') {
          try { await fileService.saveToFolder(newName, blob); local = true; }
          catch (e) { console.warn('[Editor] saveToFolder → Share fallback', e && e.message); }
        }
        if (!local) await fileService.exportBlob(newName, blob);
        toast(t('toast.savedCopy'), 'success');
        if (local) fileService.rescan().catch(e => console.warn('[Editor] rescan после сохранения', e));
      }
      if (result.warning === 'coverSkipped') toast(t('toast.coverSkipped'), 'warning');
      setProgress(1);
      markClean();
    } catch (e) {
      console.error('[Editor] save', e);
      if (e && e.code === 'needRescan') toast(t('player.needRescan'), 'warning');
      else if (e && e.code === 'tooLarge') toast(t('toast.tooLarge'), 'error');
      else toast(t('toast.saveFail'), 'error');
    } finally { busy = false; saveBtn.disabled = false; }
  });

  return () => {
    if (coverPreview) URL.revokeObjectURL(coverPreview);
    artistsInput.destroy(); featuredInput.destroy(); albumsInput.destroy();
  };
}