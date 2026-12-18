// js/views/editor/colorZone.js
/* ============================================================
ONYX · Карточка «Цвет трека» в редакторе (адаптивная тема).
Свотч + HEX + бейдж источника (авто/ручной/не задан).
· «Из обложки» — trackColorService.autoColor: доминанта обложки
  ФАЙЛА (явное действие перезаписывает и ручной цвет);
· «Пипетка» — colorPicker по ТОМУ, что на экране (previewUrl,
  включая ещё не сохранённую замену обложки) → ручной цвет;
· HEX-инпут — строгая валидация #RGB/#RRGGBB, Enter = применить;
· «Сбросить» — снять ручной цвет, ленивый авто-пересчёт.
Цвет коммитится СРАЗУ через сервис (JSON-сайдкар), аудиофайл не
трогается и dirty-логика редактора не меняется. Rename перечитывает
трек через getTrack() — цвет следует за новым id (хук fileService).
============================================================ */
import trackColorService from '../../services/trackColorService.js';
import { openColorPicker } from '../../components/colorPicker.js';
import { toast } from '../../components/modal.js';
import { icon } from '../../utils/icons.js';
import { esc } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';
import { normalizeHex } from '../../utils/accentPalette.js';

/**
* @param {{root:HTMLElement, getTrack:()=>Object|null, getCoverUrl:()=>string|null}} o
* @returns {{refresh:Function, destroy:Function}}
*/
export function createColorZone({ root, getTrack, getCoverUrl }) {
if (!root) {
console.warn('[ColorZone] root не передан — карточка цвета не смонтирована');
return { refresh() {}, destroy() {} };
}
let alive = true;
let busy = false;
let token = 0;

root.innerHTML = `
<div class="tcz">
<div class="tcz-row">
<span class="tcz-swatch is-empty" data-swatch>${icon('palette')}</span>
<div class="tcz-info">
<b class="tcz-hex" data-hex>—</b>
<span class="tcz-src" data-src>${esc(t('editor.color.src.none'))}</span>
</div>
</div>
<div class="tcz-actions">
<button type="button" class="btn btn-s" data-auto>${icon('sparkle')}<span>${esc(t('editor.color.auto'))}</span></button>
<button type="button" class="btn btn-s" data-pick>${icon('eyedropper')}<span>${esc(t('editor.color.pick'))}</span></button>
<button type="button" class="btn btn-s btn-ghost hidden" data-reset>${icon('refresh')}<span>${esc(t('editor.color.reset'))}</span></button>
</div>
<div class="tcz-field">
<input class="input tcz-input" data-hex-input type="text" maxlength="7" autocomplete="off" spellcheck="false"
placeholder="${esc(t('editor.color.hexPh'))}" aria-label="${esc(t('editor.color.hexLabel'))}">
<button type="button" class="btn btn-s" data-apply>${icon('check')}<span>${esc(t('editor.color.apply'))}</span></button>
</div>
<p class="tcz-note hidden" data-note>${esc(t('editor.color.noCover'))}</p>
</div>`;

const swatch = root.querySelector('[data-swatch]');
const hexEl = root.querySelector('[data-hex]');
const srcEl = root.querySelector('[data-src]');
const autoBtn = root.querySelector('[data-auto]');
const pickBtn = root.querySelector('[data-pick]');
const resetBtn = root.querySelector('[data-reset]');
const hexInput = root.querySelector('[data-hex-input]');
const applyBtn = root.querySelector('[data-apply]');
const note = root.querySelector('[data-note]');

/* ---------- отрисовка состояния ---------- */
function paint() {
if (!alive) return;
const tr = getTrack();
const hex = tr ? trackColorService.getColor(tr) : null;
const src = tr ? trackColorService.sourceOf(tr) : null;
swatch.classList.toggle('is-empty', !hex);
swatch.style.background = hex || '';
hexEl.textContent = hex || '—';
srcEl.textContent = t(src === 'manual' ? 'editor.color.src.manual'
: src === 'auto' ? 'editor.color.src.auto'
: 'editor.color.src.none');
srcEl.classList.toggle('is-manual', src === 'manual');
resetBtn.classList.toggle('hidden', src !== 'manual');
/* Не перетираем текст, пока пользователь печатает. */
if (document.activeElement !== hexInput) {
hexInput.value = hex || '';
hexInput.classList.remove('is-invalid');
}
}

function syncCover() {
if (!alive) return;
const tr = getTrack();
const preview = !!getCoverUrl();
const hasCover = preview || !!(tr && tr.coverKey);
autoBtn.disabled = busy || !hasCover;
pickBtn.disabled = busy || !preview;
applyBtn.disabled = busy;
note.classList.toggle('hidden', hasCover);
}

/** Синхронная покраска + ленивый авто-расчёт (сервис сам дедупит). */
async function refresh() {
if (!alive) return;
paint();
syncCover();
const tr = getTrack();
if (!tr) return;
const mine = ++token;
try {
await trackColorService.ensureColor(tr);
if (!alive || mine !== token) return;
const now = getTrack();
if (!now || now.id !== tr.id) return; // трек сменился (save/rename) — результат устарел
paint();
} catch (e) {
console.warn('[ColorZone] ensureColor:', e && e.message);
}
}

/* ---------- действия ---------- */
async function onAuto() {
const tr = getTrack();
if (busy || !alive || !tr) return;
busy = true; syncCover();
try {
const hex = await trackColorService.autoColor(tr);
if (!alive) return;
toast(hex ? t('editor.color.derived', { hex }) : t('editor.color.deriveFail'), hex ? 'success' : 'info');
} catch (e) {
console.warn('[ColorZone] auto:', e && e.message);
if (alive) toast(t('editor.color.deriveFail'), 'error');
} finally {
busy = false;
if (alive) { paint(); syncCover(); }
}
}

async function commitManual(hex) {
const tr = getTrack();
if (!tr || !alive) return;
try {
const saved = await trackColorService.setManual(tr, hex);
if (!alive) return;
if (saved) toast(t('editor.color.applied', { hex: saved }), 'success');
else toast(t('editor.color.invalid'), 'warning');
paint();
} catch (e) {
console.warn('[ColorZone] setManual:', e && e.message);
if (alive) toast(t('editor.color.invalid'), 'error');
}
}

async function onPick() {
const tr = getTrack();
const url = getCoverUrl();
if (busy || !alive || !tr || !url) return;
const hex = await openColorPicker({ imageUrl: url, initialHex: trackColorService.getColor(tr) });
if (!alive || !hex) return;
await commitManual(hex);
}

function onApply() {
if (busy || !alive) return;
const hex = normalizeHex(hexInput.value);
if (!hex) {
hexInput.classList.add('is-invalid');
toast(t('editor.color.invalid'), 'warning');
return;
}
hexInput.classList.remove('is-invalid');
hexInput.value = hex;
commitManual(hex);
}

async function onReset() {
const tr = getTrack();
if (busy || !alive || !tr) return;
try {
await trackColorService.clearToAuto(tr);
if (!alive) return;
toast(t('editor.color.resetDone'), 'info');
paint(); syncCover();
} catch (e) {
console.warn('[ColorZone] reset:', e && e.message);
}
}

const onHexInput = () => hexInput.classList.remove('is-invalid');
const onHexKey = e => { if (e.key === 'Enter') { e.preventDefault(); onApply(); } };

autoBtn.addEventListener('click', onAuto);
pickBtn.addEventListener('click', onPick);
applyBtn.addEventListener('click', onApply);
resetBtn.addEventListener('click', onReset);
hexInput.addEventListener('input', onHexInput);
hexInput.addEventListener('keydown', onHexKey);

/* Сервис шлёт точечное событие при смене цвета (bulk/rename/reload). */
const onColorEvent = e => {
if (!alive) return;
const id = e.detail && e.detail.id;
const tr = getTrack();
if (!id) { refresh(); return; }
if (tr && id === tr.id) paint();
};
window.addEventListener('onyx:trackcolor', onColorEvent);

refresh();
console.log('[ColorZone] карточка цвета смонтирована');

return {
refresh,
destroy() {
alive = false;
token++;
window.removeEventListener('onyx:trackcolor', onColorEvent);
autoBtn.removeEventListener('click', onAuto);
pickBtn.removeEventListener('click', onPick);
applyBtn.removeEventListener('click', onApply);
resetBtn.removeEventListener('click', onReset);
hexInput.removeEventListener('input', onHexInput);
hexInput.removeEventListener('keydown', onHexKey);
console.log('[ColorZone] размонтирована');
},
};
}

// TODO: Future Enhancement — пресеты недавних цветов и палитра из 2–3 доминант.
export default { createColorZone };