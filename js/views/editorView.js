// js/views/editorView.js
/* ============================================================
ONYX · Редактор тегов — ОРКЕСТРАТОР.
ИЗМЕНЕНО (декомпозиция): файл держал индекс арта подсказок,
чипы авторства, черновик/dirty/авто-имя, превью, сохранение и
карту тостов в одном замыкании. Теперь он только собирает
модули и владеет состоянием экрана:
editor/dom.js           разметка + refs (классы 1:1)
editor/suggestArt.js    альбом → трек-носитель обложки, аватары
editor/creditsFields.js Авторы / Фиты / Альбомы + коллаборации
editor/draft.js         snapshot / isDirty / autoName / payload
editor/saveToasts.js    failMessage + warning/success тосты
editor/coverZone.js     обложка (keep / replace / remove)
editor/colorZone.js     карточка «Цвет трека» (адаптивная тема)
editor/saveFlow.js      read → write → save → rename → commit
Здесь остались: deep-link и пустое состояние, режим сохранения,
busy/progress, живое превью, базовая обложка, doSave, Ctrl+Enter
и cleanup.
ПОВЕДЕНИЕ НЕ МЕНЯЛОСЬ:
· имя файла автособирается, пока пользователь не правил его вручную;
· «Сохранить» доступена при dirty ИЛИ в режиме копии;
· цвет трека коммитится сразу в сайдкар и НЕ участвует в dirty;
· после rename — replace-навигация на новый id, цвет/обложка
  пересверяются, кэш арта альбомов сбрасывается.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import { emptyState } from '../components/emptyState.js';
import { createProgressBar } from '../components/progressBar.js';
import { debounce } from '../utils/helpers.js';
import { parseCredits, buildLibraryIndex } from '../utils/credits.js';
import { resolveTrack } from '../utils/resolveTrack.js';
import tagService from '../services/tagService.js';
import saveFlow from './editor/saveFlow.js';
import { buildEditorDom, previewHtml } from './editor/dom.js';
import { createCoverZone } from './editor/coverZone.js';
import { createColorZone } from './editor/colorZone.js';
import { createSuggestArt } from './editor/suggestArt.js';
import { createCreditsFields } from './editor/creditsFields.js';
import { createDraft } from './editor/draft.js';
import { notifyCancelled, notifyFail, notifyWarning, notifySaved } from './editor/saveToasts.js';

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
  const art = createSuggestArt();

  let mode = 'overwrite';
  let busy = false;
  let alive = true;
  let coverToken = 0;

  const { el, refs } = buildEditorDom(track);
  outlet.appendChild(el);

  const bar = createProgressBar(refs.progressFill);

  /* ---------- обложка: единственный контрол (тап / удержание) ---------- */
  const zone = createCoverZone({
    track,
    onIntent: () => { renderPreview(); syncSaveState(); colorZone.refresh(); },
  });

  /* ---------- авторство: чипы + коллаборации ---------- */
  const fields = createCreditsFields({
    refs,
    index,
    initial: parseCredits(track),
    art,
    onChange: () => onDraftChange(),
  });

  /* ---------- цвет трека: коммит сразу в сайдкар, аудио не трогает ---------- */
  const colorZone = createColorZone({
    root: refs.colorZone,
    getTrack: () => track,
    getCoverUrl: () => zone.previewUrl(),
  });

  /* ---------- черновик: dirty / авто-имя / payload ---------- */
  const draft = createDraft({
    refs,
    getTrack: () => track,
    fields,
    isCoverChanged: () => zone.changed(),
    getCoverIntent: () => zone.intent(),
  });

  function syncSaveState() {
    if (!alive) return;
    const dirty = draft.isDirty();
    refs.dirty.classList.toggle('hidden', !dirty);
    refs.save.disabled = busy || (!dirty && mode !== 'copy');
    refs.save.textContent = mode === 'copy' ? 'Сохранить копию' : 'Сохранить';
  }

  function renderPreview() {
    if (!alive) return;
    refs.preview.innerHTML = previewHtml(draft.draftTrack(), zone.previewUrl());
    zone.bind(refs.preview.querySelector('.track-cover'));
    refs.sub.textContent = draft.fileName() || track.name;
  }
  const schedulePreview = debounce(renderPreview, 120);

  function onDraftChange() {
    draft.autoName();
    fields.refreshCollabs();
    schedulePreview();
    syncSaveState();
  }

  /* ---------- поля и режим ---------- */
  const onTitle = () => onDraftChange();
  const onName = () => { draft.touchName(); schedulePreview(); syncSaveState(); };
  refs.fTitle.addEventListener('input', onTitle);
  refs.fName.addEventListener('input', onName);

  const onMode = e => {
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
  };
  refs.mode.addEventListener('click', onMode);

  const onBack = () => router.back('/library');
  refs.back.addEventListener('click', onBack);

  /* ---------- прогресс ---------- */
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

  /* ---------- базовая обложка «как в файле» ---------- */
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
    colorZone.refresh();   // пипетка/авто разблокируются, когда обложка известна
  }

  /* ---------- сохранение ---------- */
  async function doSave() {
    if (busy || !alive) return;
    busy = true; syncSaveState(); setStage('write'); setProgress(0.05);

    const payload = draft.payload(mode);
    if (!payload) { busy = false; syncSaveState(); setStage(''); return; }
    console.log('[Editor] save:', { id: track.id, mode, name: payload.name, tags: payload.tags });

    try {
      const result = await saveFlow.save(payload, { onStage: setStage, onProgress: setProgress });

      if (result && result.cancelled) { notifyCancelled(); return; }

      if (!result || !result.ok) {
        const reason = result && result.reason;
        console.error('[Editor] save отказ:', reason, result && result.detail);
        notifyFail(reason);
        return;
      }

      notifyWarning(result.warning);

      track = result.finalTrack || track;
      draft.reset();
      zone.reset();
      refs.title.textContent = track.title || track.name;
      refs.fName.value = track.name || refs.fName.value;

      notifySaved(mode);

      art.invalidate();     // обложки альбомов могли обновиться
      loadBaseCover();
      renderPreview();
      syncSaveState();
      colorZone.refresh();  // новый id после rename / новая обложка → цвет пересверяется

      if (result.renamed) router.navigate('/editor/' + encodeURIComponent(track.id), true);
    } catch (e) {
      const reason = (e && (e.reason || e.code)) || (e && e.message);
      console.error('[Editor] save исключение:', e);
      notifyFail(reason);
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

  renderPreview();
  syncSaveState();
  loadBaseCover();
  console.log('[Editor] экран открыт:', track.id, '(подсказки/чипы/черновик/тосты вынесены)');

  return () => {
    alive = false;
    coverToken++;
    bar.destroy();
    zone.destroy();
    colorZone.destroy();
    fields.destroy();
    draft.destroy();
    el.removeEventListener('keydown', onKey);
    refs.fTitle.removeEventListener('input', onTitle);
    refs.fName.removeEventListener('input', onName);
    refs.mode.removeEventListener('click', onMode);
    refs.save.removeEventListener('click', doSave);
    refs.back.removeEventListener('click', onBack);
    el.remove();
    console.log('[Editor] экран закрыт, ресурсы освобождены');
  };
}

// TODO: Future Enhancement — пакетное редактирование выделенных треков.
export default { mount };