// js/views/trimmer/dom.js
/* ============================================================
ONYX · Триммер: разметка и ссылки.
Выделено из trimmerView (был ~550 строк: разметка + границы +
превью + волна + коммит в одном файле). Классы и data-атрибуты
сохранены 1:1 — CSS (css/trimmer.css, components/controls.css,
editor.css для .ed-mode) не меняется.
Здесь только DOM: FORMATS, шаблон, refs.
ИЗМЕНЕНО (партия W2): ФОРМАТ больше не нативный <select>.
Системный пикер Android выбивался из языка приложения; теперь
поле монтирует ОБЩЕЕ ядро components/select.js (то же, что
у настроек и mergeDialog). Классы .ctl-select* уже описаны в
components/controls.css — новых стилей не потребовалось.
· обёртка поля стала <div class="field"> вместо <label>: внутри
  теперь кнопка-триггер, а не labelable-контрол;
· refs.formatEl — ИНСТАНС селекта с аксессорами value/disabled,
  поэтому trimmerView читает `refs.formatEl.value` и пишет
  `refs.formatEl.disabled = …` ровно как раньше;
· boundary '.view-scroll' — меню само уходит вверх у нижнего края
  карточки экспорта (портал не нужен, клип совпадает с boundary);
· destroy() селекта обязателен в cleanup экрана (trimmerView).
============================================================ */
import { icon } from '../../utils/icons.js';
import { $, $$, esc, ensureExt } from '../../utils/helpers.js';
import { sanitizeFileName } from '../../utils/loader.js';
import { t } from '../../utils/strings.js';
import { createSelect } from '../../components/select.js';
export const FORMATS = [
['source', null],
['mp3', 'MP3'],
['wav', 'WAV'],
['m4a', 'M4A (AAC)'],
['ogg', 'OGG'],
['flac', 'FLAC'],
];
export function buildTrimmerDom(track, srcExt) {
const el = document.createElement('section');
el.className = 'view';
el.innerHTML = `
<header class="view-head">
<button class="icon-btn" data-back aria-label="${esc(t('editor.back'))}">${icon('back')}</button>
<div class="grow"><h1 class="view-title">${esc(t('trimmer.title'))}</h1><div class="view-sub" data-sub></div></div>
</header>
<div class="view-scroll trimmer-scroll">
<div class="card">
<div class="card-title">${esc(t('trimmer.waveform'))}</div>
<div class="trimmer-wave" data-wave><div class="empty-text">${esc(t('common.loading'))}</div></div>
<div class="trimmer-times">
<span class="mono" data-start-label>0:00</span>
<span class="mono" data-region-len>0:00.0</span>
<span class="mono" data-end-label>—:—</span>
</div>
<div class="trimmer-handles">
<div class="trimmer-handle">
<div class="trimmer-handle-head">
<span class="field-label">${esc(t('trimmer.start'))}</span>
<b class="mono" data-fine-start>0:00.0</b>
</div>
<div class="trimmer-handle-row">
<button type="button" class="trimmer-nudge" data-nudge="start:-1">${icon('back')}<span data-nudge-n>1</span></button>
<input class="range" data-start type="range" min="0" max="100" step="0.01" value="0" aria-label="${esc(t('trimmer.start'))}">
<button type="button" class="trimmer-nudge" data-nudge="start:1"><span data-nudge-n>1</span>${icon('chevronRight')}</button>
</div>
</div>
<div class="trimmer-handle">
<div class="trimmer-handle-head">
<span class="field-label">${esc(t('trimmer.end'))}</span>
<b class="mono" data-fine-end>0:00.0</b>
</div>
<div class="trimmer-handle-row">
<button type="button" class="trimmer-nudge" data-nudge="end:-1">${icon('back')}<span data-nudge-n>1</span></button>
<input class="range" data-end type="range" min="0" max="100" step="0.01" value="100" aria-label="${esc(t('trimmer.end'))}">
<button type="button" class="trimmer-nudge" data-nudge="end:1"><span data-nudge-n>1</span>${icon('chevronRight')}</button>
</div>
</div>
</div>
<div class="trimmer-step">
<span class="field-label">${esc(t('trimmer.step'))}</span>
<div class="chips" data-step role="group" aria-label="${esc(t('trimmer.step'))}"></div>
</div>
<div class="trimmer-preview">
<div class="chips" data-pmode role="group" aria-label="${esc(t('trimmer.preview'))}"></div>
<div class="chips" data-plen role="group" aria-label="${esc(t('trimmer.preview.len'))}"></div>
<div class="trimmer-preview-run">
<button class="btn btn-s btn-primary" data-preview>${icon('play')}<span>${esc(t('trimmer.preview.play'))}</span></button>
<button class="btn btn-s btn-ghost" data-stop disabled>${icon('pause')}<span>${esc(t('trimmer.preview.stop'))}</span></button>
<span class="mono" data-preview-time>0:00.0 / 0:00.0</span>
</div>
<div class="trimmer-preview-bar"><i data-preview-bar></i></div>
<p class="form-hint muted" data-preview-hint></p>
</div>
</div>
<div class="card">
<div class="card-title">${esc(t('trimmer.export'))}</div>
<div class="segmented ed-mode" data-mode role="group" aria-label="${esc(t('trimmer.saveMode'))}">
<button type="button" data-v="overwrite" aria-pressed="false">
<span class="seg-label">${esc(t('trimmer.mode.overwrite'))}</span><small>${esc(t('trimmer.mode.overwriteDesc'))}</small>
</button>
<button type="button" data-v="copy" class="is-active" aria-pressed="true">
<span class="seg-label">${esc(t('trimmer.mode.copy'))}</span><small>${esc(t('trimmer.mode.copyDesc'))}</small>
</button>
</div>
<div class="trimmer-fields">
<label class="field"><span class="field-label">${esc(t('editor.fileName'))}</span><input class="input" data-name value="${esc(ensureExt(sanitizeFileName((track.title || 'track') + ' (trim)'), srcExt))}" autocomplete="off" spellcheck="false"></label>
<div class="field"><span class="field-label">${esc(t('trimmer.format'))}</span><div data-format-slot></div></div>
</div>
<div class="trimmer-progress hidden" data-progress>
<div class="scan-banner-top"><span class="loader-squares"><i></i><i></i><i></i></span><span data-progress-label>${esc(t('trimmer.processing'))}</span><span class="num" data-progress-num>0%</span></div>
<div class="scan-bar"><i data-progress-bar></i></div>
</div>
<div class="trimmer-actions">
<button class="btn btn-primary" data-trim>${icon('scissors')}<span data-trim-label>${esc(t('trimmer.trimCopy'))}</span></button>
<button class="btn btn-ghost hidden" data-cancel-trim>${esc(t('common.cancel'))}</button>
</div>
</div>
<div class="card hidden" data-result>
<div class="card-title">${esc(t('trimmer.result'))}</div>
<audio controls data-result-audio style="width:100%"></audio>
<div class="trimmer-actions"><button class="btn btn-primary" data-download>${icon('download')}<span>${esc(t('trimmer.download'))}</span></button></div>
</div>
</div>`;
/* Формат: общее ядро селекта вместо нативного пикера. */
const formatSel = createSelect({
options: FORMATS.map(([v, label]) => ({ value: v, label: label || t('trimmer.formatSource') })),
value: 'source',
label: t('trimmer.format'),
boundary: '.view-scroll',
});
$('[data-format-slot]', el).appendChild(formatSel.el);
const refs = {
back: $('[data-back]', el),
sub: $('[data-sub]', el),
wave: $('[data-wave]', el),
startLabel: $('[data-start-label]', el),
regionLen: $('[data-region-len]', el),
endLabel: $('[data-end-label]', el),
fineStart: $('[data-fine-start]', el),
fineEnd: $('[data-fine-end]', el),
startEl: $('[data-start]', el),
endEl: $('[data-end]', el),
nudges: $$('[data-nudge]', el),
stepBox: $('[data-step]', el),
previewBox: $('.trimmer-preview', el),
pmodeBox: $('[data-pmode]', el),
plenBox: $('[data-plen]', el),
previewBtn: $('[data-preview]', el),
stopBtn: $('[data-stop]', el),
previewTime: $('[data-preview-time]', el),
previewBar: $('[data-preview-bar]', el),
previewHint: $('[data-preview-hint]', el),
modeBox: $('[data-mode]', el),
nameEl: $('[data-name]', el),
formatEl: formatSel,
progressEl: $('[data-progress]', el),
progressBar: $('[data-progress-bar]', el),
progressNum: $('[data-progress-num]', el),
progressLabel: $('[data-progress-label]', el),
trimBtn: $('[data-trim]', el),
trimLabel: $('[data-trim-label]', el),
cancelBtn: $('[data-cancel-trim]', el),
resultBox: $('[data-result]', el),
resultAudio: $('[data-result-audio]', el),
downloadBtn: $('[data-download]', el),
};
return { el, refs };
}
export default { buildTrimmerDom, FORMATS };