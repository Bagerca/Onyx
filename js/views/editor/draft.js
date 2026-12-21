// js/views/editor/draft.js
/* ============================================================
ONYX · Черновик редактора: состояние формы и её деривации.
Выделено из editorView.js — здесь одно правило на все пути:
· snapshot / isDirty — «есть несохранённые изменения» (бейдж,
доступность кнопки «Сохранить»);
· autoName — канон имени файла (utils/trackFileName, общий с
массовой нормализацией), пока пользователь не правил имя вручную;
· draftTrack — трек для живого превью «как в библиотеке»;
· tags / payload — ровно то, что уходит в saveFlow.
Черновик НЕ владеет полями авторства (ими владеет creditsFields)
и НЕ знает про DOM сохранения: только refs формы + getTrack().
Поведение прежнее 1:1, включая fallback-строки имени и порядок
полей в tags.
ИЗМЕНЕНО (партия U1b): локальная sameList удалена — это дословная
копия utils/fn.listEquals (сравнение списков имён без регистра).
Черновик импортирует listEquals через фасад helpers; правило
сравнения теперь одно на приложение, «мёртвый» экспорт ожил.
Контракт: createDraft({refs, getTrack, fields, isCoverChanged,
getCoverIntent}) → { title, fileName, isDirty, touchName, autoName,
draftTrack, tags, payload, reset, destroy }.
============================================================ */
import { trackExt, listEquals } from '../../utils/helpers.js';
import { composeArtist, composeAlbums } from '../../utils/credits.js';
import { sanitizeName, composeFileName } from '../../utils/trackFileName.js';

export function createDraft({
  refs,
  getTrack,
  fields,
  isCoverChanged = () => false,
  getCoverIntent = () => ({ mode: 'keep' }),
} = {}) {
  if (!refs || typeof getTrack !== 'function' || !fields) {
    console.warn('[Editor] draft: refs/getTrack/fields не заданы — черновик не смонтирован');
    return {
      title() { return ''; }, fileName() { return ''; },
      isDirty() { return false; }, touchName() {}, autoName() {},
      draftTrack() { return getTrack ? getTrack() : null; },
      tags() { return {}; }, payload() { return null; },
      reset() {}, destroy() {},
    };
  }
  let nameTouched = false;
  const title = () => refs.fTitle.value.trim();
  const fileName = () => refs.fName.value.trim();

  function take() {
    return {
      title: title(),
      artists: fields.artists,
      featured: fields.featured,
      albums: fields.albums,
      name: fileName(),
    };
  }
  let snap = take();

  function isDirty() {
    if (title() !== snap.title) return true;
    if (!listEquals(fields.artists, snap.artists)) return true;
    if (!listEquals(fields.featured, snap.featured)) return true;
    if (!listEquals(fields.albums, snap.albums)) return true;
    if (fileName() !== snap.name) return true;
    if (isCoverChanged()) return true;
    return false;
  }

  /** Канон имени — общий с renameService (utils/trackFileName.js). */
  function autoName() {
    if (nameTouched) return;
    const tr = getTrack();
    refs.fName.value = composeFileName(fields.artists, title() || (tr && tr.title), trackExt(tr));
  }

  /** Трек для превью: живые поля поверх сохранённого трека. */
  function draftTrack() {
    const tr = getTrack() || {};
    return {
      ...tr,
      title: title() || tr.title || tr.name,
      artist: composeArtist(fields.artists, fields.featured),
      album: composeAlbums(fields.albums),
      artists: fields.artists,
      featured: fields.featured,
      albums: fields.albums,
    };
  }

  function tags() {
    const tr = getTrack() || {};
    return {
      title: title() || tr.title || '',
      artist: composeArtist(fields.artists, fields.featured),
      album: composeAlbums(fields.albums),
      albumArtist: tr.albumArtist || '',
      year: tr.year || '',
      genre: tr.genre || '',
      track: tr.track || '',
      comment: tr.comment || '',
    };
  }

  /** Полный payload для saveFlow (read → write → save → rename → commit). */
  function payload(mode) {
    const tr = getTrack();
    if (!tr) return null;
    return {
      track: tr,
      mode: mode === 'copy' ? 'copy' : 'overwrite',
      name: sanitizeName(fileName() || tr.name, trackExt(tr)),
      tags: tags(),
      cover: getCoverIntent(),
      patchExtra: {
        artists: fields.artists,
        featured: fields.featured,
        albums: fields.albums,
      },
    };
  }

  return {
    title,
    fileName,
    isDirty,
    touchName() { nameTouched = true; },
    autoName,
    draftTrack,
    tags,
    payload,
    /** После успешного коммита: снимок формы + имя снова автособираемое. */
    reset() { snap = take(); nameTouched = false; },
    destroy() { snap = null; },
  };
}
export default { createDraft };