// js/views/editorView.js
/* ============================================================
ONYX · Редактор тегов.
УНИФИКАЦИЯ:
· индекс подсказок / коллаборации → utils/credits.js;
· deep-link → utils/resolveTrack.js; «Назад» → router.back;
· расширение трека → helpers.trackExt, сравнение списков →
helpers.listEquals;
· пустое состояние → components/emptyState.js (единый вид с
библиотекой/коллекциями/триммером);
· полоса сохранения → components/progressBar.js (квантование +
отсечка повторов, transform остаётся в CSS .ed-progress i).
НОВОЕ: подсказки авторов / фитов / альбомов открываются СРАЗУ по
фокусу (топ по кол-ву треков), фильтруются вводом и несут
аватарки: артист — файл-аватар из папки музыки
(artistAvatarService), альбом — обложка первого трека с этим
альбомом; без картинки — плейсхолдер.
НОВОЕ: канон имени файла вынесен в utils/trackFileName.js —
sanitizeName/composeFileName общие с массовой нормализацией
(services/renameService), локальная копия правила удалена.
Имя редактора и имя массового переименования гарантированно
совпадают; пробельное название нормализуется в «Без названия»
(раньше собирался хвост «Исполнитель —»).
Поведение сохранения/превью/обложки не менялось.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import { toast } from '../components/modal.js';
import { emptyState } from '../components/emptyState.js';
import { createProgressBar } from '../components/progressBar.js';
import { esc, debounce, trackExt, listEquals } from '../utils/helpers.js';
import { sanitizeName, composeFileName } from '../utils/trackFileName.js';
import { parseCredits, composeArtist, composeAlbums, buildLibraryIndex, suggestFromIndex, collabsFromIndex } from '../utils/credits.js';
import { resolveTrack } from '../utils/resolveTrack.js';
import tagService from '../services/tagService.js';
import artistAvatarService from '../services/artistAvatarService.js';
import saveFlow from './editor/saveFlow.js';
import { buildEditorDom, previewHtml, chipInput } from './editor/dom.js';
import { createCoverZone } from './editor/coverZone.js';

function failMessage(reason) {
  switch (reason) {
    case 'trackRequired': return 'Трек не выбран. Откройте редактор из библиотеки.';
    case 'ffmpegAssetsMissing': return 'Движок FFmpeg не установлен. Выполните: npm run vendor, затем пересоберите веб (npm run build:web).';
    case 'ffmpegLoadTimeout':
    case 'ffmpegLoadFailed':
    case 'ffmpegClassMissing': return 'Движок обработки не загрузился. Перезапустите приложение и попробуйте снова.';
    case 'ffmpegCrash':
    case 'ffmpegExecTimeout':
    case 'ffmpegExit': return 'Движок обработки не смог записать теги в этот файл.';
    case 'tooLarge': return 'Файл слишком большой для обработки.';
    case 'readFailed':
    case 'readEmpty':
    case 'needRescan': return 'Файл недоступен. Пересканируйте папку в настройках.';
    case 'coverDecode': return 'Не удалось прочитать выбранное изображение.';
    case 'coverEmbed': return 'Не удалось встроить обложку в этот формат.';
    case 'writeEmpty':
    case 'writeSuspicious': return 'Результат обработки повреждён — оригинал НЕ изменён. Подробности в консоли.';
    default: return 'Не удалось сохранить изменения. Подробности в консоли.';
  }
}

async function invokeSave(payload, hooks) {
  return await saveFlow.save(payload, hooks);
}

export function mount(outlet, ctx) {
  let track = resolveTrack(ctx);
  if (!track) {
    const el = document.createElement('section');
    el.className = 'view ed';
    el.appendChild(emptyState({
      cls: 'ed-empty',
      icon: 'alert',
      text: 'Трек не найден.',
      textCls: 'muted',
      actions: [{ label: 'В библиотеку', onClick: () => router.navigate('/library') }],
    }));
    outlet.appendChild(el);
    return () => { el.remove(); };
  }

  const index = buildLibraryIndex(store.get().library.tracks);

  /* ---------- Аватарки подсказок ---------- */
  /* Альбом → трек-носитель обложки (первый с coverKey, иначе первый). */
  let albumArtTracks = null;
  const albumArt = new Map();
  const albumUrlCache = new Map();

  function ensureAlbumArt() {
    const tracks = store.get().library.tracks;
    if (albumArtTracks === tracks) return;
    albumArtTracks = tracks;
    albumArt.clear();
    albumUrlCache.clear();
    for (const tr of tracks) {
      let c; try { c = parseCredits(tr); } catch (_) { continue; }
      for (const a of (c.albums || [])) {
        const k = String(a || '').toLowerCase();
        if (!k) continue;
        const cur = albumArt.get(k);
        if (!cur || (!cur.coverKey && tr.coverKey)) albumArt.set(k, tr);
      }
    }
  }

  async function albumCover(item) {
    ensureAlbumArt();
    const k = String(item && item.name || '').toLowerCase();
    if (!k) return null;
    if (albumUrlCache.has(k)) return albumUrlCache.get(k);
    const tr = albumArt.get(k);
    let url = null;
    if (tr) {
      try { url = (await tagService.coverUrl(tr)) || (await tagService.ensureCover(tr)); }
      catch (e) { console.warn('[Editor] обложка альбома', item.name, e && e.message); }
    }
    albumUrlCache.set(k, url || null);
    return url || null;
  }

  async function artistCover(item) {
    try { return await artistAvatarService.avatarUrl(item && item.name); }
    catch (e) { console.warn('[Editor] аватар артиста', item && item.name, e && e.message); return null; }
  }

  const initial = parseCredits(track);
  let artists = [...(initial.artists || [])];
  let featured = [...(initial.featured || [])];
  let albums = [...(initial.albums || [])];
  let mode = 'overwrite';
  let busy = false;
  let alive = true;
  let nameTouched = false;
  let coverToken = 0;

  const { el, refs } = buildEditorDom(track);
  outlet.appendChild(el);
  const bar = createProgressBar(refs.progressFill);
  const zone = createCoverZone({ track, onIntent: () => { renderPreview(); syncSaveState(); } });

  const artistsInput = chipInput({
    placeholder: 'Имя исполнителя…', label: 'Исполнитель', values: artists,
    suggest: (q, used) => suggestFromIndex(index.artists, q, used),
    onChange: v => { artists = v; onDraftChange(); },
    avatar: artistCover, avatarIcon: 'user',
  });
  const featuredInput = chipInput({
    placeholder: 'Кто участвует…', label: 'При участии', values: featured,
    suggest: (q, used) => suggestFromIndex(index.artists, q, used),
    onChange: v => { featured = v; onDraftChange(); },
    avatar: artistCover, avatarIcon: 'user',
  });
  const albumsInput = chipInput({
    placeholder: 'Название альбома…', label: 'Альбом', values: albums,
    suggest: (q, used) => suggestFromIndex(index.albums, q, used),
    onChange: v => { albums = v; onDraftChange(); },
    avatar: albumCover, avatarIcon: 'disc',
  });
  refs.fArtists.appendChild(artistsInput.el);
  refs.fFeatured.appendChild(featuredInput.el);
  refs.fAlbums.appendChild(albumsInput.el);

  let snapshot = takeSnapshot();

  function takeSnapshot() {
    return { title: refs.fTitle.value.trim(), artists: [...artists], featured: [...featured], albums: [...albums], name: refs.fName.value.trim() };
  }

  function isDirty() {
    if (refs.fTitle.value.trim() !== snapshot.title) return true;
    if (!listEquals(artists, snapshot.artists)) return true;
    if (!listEquals(featured, snapshot.featured)) return true;
    if (!listEquals(albums, snapshot.albums)) return true;
    if (refs.fName.value.trim() !== snapshot.name) return true;
    if (zone.changed()) return true;
    return false;
  }

  function syncSaveState() {
    if (!alive) return;
    const dirty = isDirty();
    refs.dirty.classList.toggle('hidden', !dirty);
    refs.save.disabled = busy || (!dirty && mode !== 'copy');
    refs.save.textContent = mode === 'copy' ? 'Сохранить копию' : 'Сохранить';
  }

  function draftTrack() {
    return {
      ...track,
      title: refs.fTitle.value.trim() || track.title || track.name,
      artist: composeArtist(artists, featured),
      album: composeAlbums(albums),
      artists: [...artists],
      featured: [...featured],
      albums: [...albums],
    };
  }

  function renderPreview() {
    if (!alive) return;
    refs.preview.innerHTML = previewHtml(draftTrack(), zone.previewUrl());
    zone.bind(refs.preview.querySelector('.track-cover'));
    refs.sub.textContent = refs.fName.value.trim() || track.name;
  }
  const schedulePreview = debounce(renderPreview, 120);

  /* Канон имени — общий с renameService (utils/trackFileName.js). */
  function autoName() {
    if (nameTouched) return;
    refs.fName.value = composeFileName(artists, refs.fTitle.value.trim() || track.title, trackExt(track));
  }

  function renderCollabs() {
    const list = collabsFromIndex(index, artists, featured, 6);
    refs.collabs.classList.toggle('hidden', !list.length);
    refs.collabsRow.innerHTML = list.map(c =>
      `<button type="button" class="chip" data-collab="${esc(c.name)}"><span>${esc(c.name)}</span><b>${c.count}</b></button>`).join('');
  }

  function onDraftChange() {
    autoName();
    renderCollabs();
    schedulePreview();
    syncSaveState();
  }

  refs.fTitle.addEventListener('input', onDraftChange);
  refs.fName.addEventListener('input', () => { nameTouched = true; schedulePreview(); syncSaveState(); });
  refs.collabsRow.addEventListener('click', e => {
    const b = e.target.closest('[data-collab]');
    if (b) featuredInput.add(b.dataset.collab);
  });

  refs.mode.addEventListener('click', e => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    mode = b.dataset.v;
    refs.mode.querySelectorAll('[data-v]').forEach(x => {
      const on = x.dataset.v === mode;
      x.classList.toggle('is-active', on);
      x.setAttribute('aria-pressed', String(on));
    });
    refs.nameHint.textContent = mode === 'copy'
      ? 'Копия будет создана рядом с оригиналом. Оригинал не изменится.'
      : 'Если имя отличается, оригинал будет переименован после записи.';
    syncSaveState();
  });

  const onBack = () => router.back('/library');
  refs.back.addEventListener('click', onBack);

  function setStage(stageName) {
    if (!alive) return;
    refs.stage.textContent = stageName === 'write' ? 'Запись тегов…'
      : stageName === 'save' ? 'Сохранение файла…'
      : stageName === 'commit' ? 'Обновление библиотеки…' : '';
    refs.progress.classList.toggle('is-on', !!stageName);
    if (!stageName) bar.reset();
  }

  function setProgress(p) {
    if (!alive) return;
    bar.set(p);
  }

  async function loadBaseCover() {
    const tok = ++coverToken;
    let url = null;
    try {
      url = await tagService.coverUrl(track);
      if (!url) url = await tagService.ensureCover(track);
    } catch (e) { console.warn('[Editor] обложка:', e && e.message); }
    if (!alive || tok !== coverToken) return;
    zone.setBase(url || null);
    renderPreview();
  }

  async function doSave() {
    if (busy || !alive) return;
    busy = true; syncSaveState(); setStage('write'); setProgress(0.05);
    const tags = {
      title: refs.fTitle.value.trim() || track.title || '',
      artist: composeArtist(artists, featured),
      album: composeAlbums(albums),
      albumArtist: track.albumArtist || '',
      year: track.year || '',
      genre: track.genre || '',
      track: track.track || '',
      comment: track.comment || '',
    };
    const name = sanitizeName(refs.fName.value.trim() || track.name, trackExt(track));
    const payload = {
      track,
      mode,
      name,
      tags,
      cover: zone.intent(),
      patchExtra: { artists: [...artists], featured: [...featured], albums: [...albums] },
    };
    console.log('[Editor] save:', { id: track.id, mode, name, tags });
    try {
      const result = await invokeSave(payload, { onStage: setStage, onProgress: setProgress });
      if (result && result.cancelled) {
        toast('Сохранение отменено', 'info');
        return;
      }
      if (!result || !result.ok) {
        const reason = result && result.reason;
        console.error('[Editor] save отказ:', reason, result && result.detail);
        toast(failMessage(reason), 'error', 4200);
        return;
      }
      if (result.warning === 'coverUnsupported' || result.warning === 'coverVerify') {
        toast('Обложка не встроена в этот формат', 'warning');
      } else if (result.warning === 'savedCopyFallback') {
        toast('Перезапись недоступна — сохранена копия', 'warning');
      } else if (result.warning === 'renameUnsupported' || result.warning === 'renameFail') {
        toast('Файл сохранён, но переименовать не удалось', 'warning');
      }
      track = result.finalTrack || track;
      snapshot = takeSnapshot();
      zone.reset();
      nameTouched = false;
      refs.title.textContent = track.title || track.name;
      refs.fName.value = track.name || refs.fName.value;
      toast(mode === 'overwrite' ? 'Оригинал перезаписан без потери качества' : 'Копия сохранена', 'success');
      albumUrlCache.clear();      // обложки альбомов могли обновиться
      loadBaseCover();
      renderPreview();
      syncSaveState();
      if (result.renamed) router.navigate('/editor/' + encodeURIComponent(track.id), true);
    } catch (e) {
      const reason = (e && (e.reason || e.code)) || (e && e.message);
      console.error('[Editor] save исключение:', e);
      toast(failMessage(reason), 'error', 4200);
    } finally {
      busy = false;
      if (alive) { setStage(''); syncSaveState(); }
    }
  }

  refs.save.addEventListener('click', doSave);
  const onKey = e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); doSave(); }
  };
  el.addEventListener('keydown', onKey);

  renderCollabs();
  renderPreview();
  syncSaveState();
  loadBaseCover();
  console.log('[Editor] экран открыт:', track.id);

  return () => {
    alive = false;
    coverToken++;
    bar.destroy();
    zone.destroy();
    artistsInput.destroy();
    featuredInput.destroy();
    albumsInput.destroy();
    el.removeEventListener('keydown', onKey);
    refs.save.removeEventListener('click', doSave);
    refs.back.removeEventListener('click', onBack);
    el.remove();
    console.log('[Editor] экран закрыт, ресурсы освобождены');
  };
}

// TODO: Future Enhancement — пакетное редактирование выделенных треков.
export default { mount };