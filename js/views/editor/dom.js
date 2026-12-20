// js/views/editor/dom.js
/* ============================================================
ONYX · Разметка редактора тегов.
Верхняя карточка — ЖИВАЯ ячейка библиотеки: рендерится тем же
билдером trackRow() из components/trackCard.js, поэтому превью
гарантированно «точь в точь» как строка в библиотеке.
Обложка сама является контролом (тап / удержание) — кнопок
«Заменить»/«Отмена» под карточкой нет.
УНИФИКАЦИЯ: локальная реализация чип-инпута удалена — теперь
это components/chipInput.js поверх components/dropdown.js.
Отсюда он реэкспортируется, чтобы импорт editorView не менялся.
Карточка «Цвет трека» между метаданными и файлом — контейнер
[data-color-zone] заполняет editor/colorZone.js.

НОВОЕ: нижняя панель помечена data-taskbar. Это контракт с
components/miniPlayer.js: хотбар замеряет её высоту (--taskbar-h)
и поднимается НАД ней, поэтому мини-плеер в редакторе больше не
перекрывает «Сохранить», а сам редактор остаётся full-bleed
(боковые отступы живут внутри секций, см. css/editor.css).
============================================================ */
import { icon } from '../../utils/icons.js';
import { $, esc } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';
import { trackRow } from '../../components/trackCard.js';
import { chipInput } from '../../components/chipInput.js';

/* Превью «как в библиотеке»: тот же билдер, что и у libraryView. */
export function previewHtml(track, url) {
  return trackRow(track, { url: url || null, current: false, playing: false });
}

export function buildEditorDom(track) {
  const el = document.createElement('section');
  el.className = 'view ed';
  el.innerHTML = `
<header class="ed-head">
<button class="icon-btn" data-back aria-label="Назад">${icon('back')}</button>
<div class="ed-head-meta">
<div class="ed-head-title" data-title>${esc(track.title || track.name)}</div>
<div class="ed-head-sub" data-sub>${esc(track.name)}</div>
</div>
<span class="ed-dirty hidden" data-dirty>Изменено</span>
</header>
<div class="ed-scroll" data-scroll>
<section class="ed-card">
<h2 class="ed-label">Как в библиотеке</h2>
<div class="ed-preview" data-preview></div>
<p class="ed-hint">Тап по обложке — выбрать новую · удержание — меню обложки</p>
</section>
<section class="ed-card">
<h2 class="ed-label">Метаданные</h2>
<label class="field">
<span class="field-label">Название</span>
<input class="input" data-f-title type="text" value="${esc(track.title || '')}" placeholder="Название трека" autocomplete="off">
</label>
<div class="field"><span class="field-label">Исполнитель</span><div data-f-artists></div></div>
<div class="field"><span class="field-label">При участии</span><div data-f-featured></div></div>
<div class="field"><span class="field-label">Альбом</span><div data-f-albums></div></div>
<div class="ed-collabs hidden" data-collabs>
<span class="ed-collabs-label">Замечен в коллаборациях</span>
<div class="chips" data-collabs-row></div>
</div>
</section>
<section class="ed-card">
<h2 class="ed-label">${esc(t('editor.color'))}</h2>
<div data-color-zone></div>
<p class="ed-hint">${esc(t('editor.colorHint'))}</p>
</section>
<section class="ed-card">
<h2 class="ed-label">Файл</h2>
<div class="segmented ed-mode" data-mode role="group" aria-label="Режим сохранения">
<button type="button" data-v="overwrite" class="is-active" aria-pressed="true">
<span class="seg-label">Перезаписать</span><small>исходный файл</small>
</button>
<button type="button" data-v="copy" aria-pressed="false">
<span class="seg-label">Новый файл</span><small>оригинал не тронут</small>
</button>
</div>
<label class="field">
<span class="field-label">Имя файла</span>
<input class="input" data-f-name type="text" value="${esc(track.name)}" autocomplete="off" spellcheck="false">
</label>
<p class="ed-hint" data-name-hint>Если имя отличается, оригинал будет переименован после записи.</p>
</section>
<div class="ed-tail"></div>
</div>
<div class="ed-savebar" data-taskbar>
<div class="ed-progress" data-progress><i data-progress-fill></i></div>
<div class="ed-stage" data-stage></div>
<button class="btn btn-primary ed-save" data-save>Сохранить</button>
</div>`;

  const refs = {
    back: $('[data-back]', el),
    title: $('[data-title]', el),
    sub: $('[data-sub]', el),
    dirty: $('[data-dirty]', el),
    scroll: $('[data-scroll]', el),
    preview: $('[data-preview]', el),
    fTitle: $('[data-f-title]', el),
    fArtists: $('[data-f-artists]', el),
    fFeatured: $('[data-f-featured]', el),
    fAlbums: $('[data-f-albums]', el),
    collabs: $('[data-collabs]', el),
    collabsRow: $('[data-collabs-row]', el),
    colorZone: $('[data-color-zone]', el),
    mode: $('[data-mode]', el),
    fName: $('[data-f-name]', el),
    nameHint: $('[data-name-hint]', el),
    progress: $('[data-progress]', el),
    progressFill: $('[data-progress-fill]', el),
    stage: $('[data-stage]', el),
    save: $('[data-save]', el),
  };
  return { el, refs };
}

export { chipInput };
export default { buildEditorDom, previewHtml, chipInput };