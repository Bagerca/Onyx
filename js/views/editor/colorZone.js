// js/views/editor/colorZone.js
/* ============================================================
ONYX · Карточка «Цвет трека» в редакторе (адаптивная тема) — v2.
ПРЕЖНЯЯ ПРОБЛЕМА: три несвязанных ряда (мелкий свотч с «—»,
кнопки, отдельный широкий HEX + «Применить») и крикливая
оранжевая строка предупреждения. Карточка читалась как форма
регистрации, а не как инструмент выбора цвета.
НОВАЯ КОМПОЗИЦИЯ:
· ГЕРОЙ: крупный свотч-кнопка (тап = пипетка по обложке, а без
  арта — фокус в HEX) + HEX-ридаут + бейдж источника;
· ЖИВОЕ ПРЕВЬЮ: мини-плеер (play-круг, полоса прогресса, строка
  авторства) внутри СКОУПА акцента — те же пять переменных, что
  ставит плеер (utils/accentPalette.applyAccentVars), поэтому
  видно ровно то, что получится на экране «Сейчас играет».
  Превью следует за набранным HEX ещё ДО применения;
· ЛЕНТА ОТТЕНКОВ: пять ступеней от текущего цвета (utils/color
  lighten/darken) — тап применяет оттенок как ручной цвет;
· ДЕЙСТВИЯ одной сеткой равных кнопок;
· HEX — единое поле с кнопкой-галочкой ВНУТРИ (не отдельный ряд);
· предупреждение — спокойная плашка с иконкой, не голый текст.
Поведение сервиса не менялось: manual вечен, auto инвалидируется
по coverKey, цвет коммитится сразу в JSON-сайдкар и НЕ участвует
в dirty/save-flow аудио. Контракт { refresh, destroy } прежний.
ИЗМЕНЕНО (партия U1b-3): локальный mode() удалён — единое чтение
режима документа themes.currentMode() (превью красится тем же
правилом, что экран плеера и общий контроллер акцента).
============================================================ */
import trackColorService from '../../services/trackColorService.js';
import { openColorPicker } from '../../components/colorPicker.js';
import { toast } from '../../components/modal.js';
import { icon } from '../../utils/icons.js';
import { esc } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';
import { normalizeHex, rgbToHex, buildPalette, applyAccentVars } from '../../utils/accentPalette.js';
import { parseColor, lighten, darken } from '../../utils/color.js';
import { creditsHtml } from '../../utils/credits.js';
import { currentMode } from '../../themes.js';

/* Ступени ленты: две тени, базовый, два света. */
const TONE_STEPS = [-0.32, -0.16, 0, 0.18, 0.36];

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
  let previewSig = '';
  let creditSig = '';
  root.innerHTML = `
<div class="tcz" data-shell>
  <div class="tcz-hero">
    <button type="button" class="tcz-swatch is-empty" data-swatch aria-label="${esc(t('editor.color.swatchPick'))}">
      <span class="tcz-swatch-ic" aria-hidden="true">${icon('palette')}</span>
    </button>
    <div class="tcz-meta">
      <div class="tcz-line">
        <b class="tcz-hex" data-hex>—</b>
        <span class="tcz-src" data-src>${esc(t('editor.color.src.none'))}</span>
      </div>
      <div class="tcz-preview" data-preview>
        <span class="tcz-preview-play" aria-hidden="true">${icon('play')}</span>
        <span class="tcz-preview-bar" aria-hidden="true"><i></i></span>
        <span class="tcz-preview-credits" data-preview-credits></span>
      </div>
      <span class="tcz-preview-cap">${esc(t('editor.color.preview'))}</span>
    </div>
  </div>
  <div class="tcz-tones hidden" data-tones>
    <span class="tcz-tones-label">${esc(t('editor.color.tones'))}</span>
    <div class="tcz-tones-row" data-tones-row></div>
  </div>
  <div class="tcz-actions">
    <button type="button" class="btn btn-s" data-auto>${icon('sparkle')}<span>${esc(t('editor.color.auto'))}</span></button>
    <button type="button" class="btn btn-s" data-pick>${icon('eyedropper')}<span>${esc(t('editor.color.pick'))}</span></button>
    <button type="button" class="btn btn-s btn-ghost hidden" data-reset>${icon('refresh')}<span>${esc(t('editor.color.reset'))}</span></button>
  </div>
  <div class="tcz-field" data-field>
    <input class="tcz-input" data-hex-input type="text" maxlength="7" autocomplete="off" spellcheck="false"
      placeholder="${esc(t('editor.color.hexPh'))}" aria-label="${esc(t('editor.color.hexLabel'))}">
    <button type="button" class="tcz-apply" data-apply aria-label="${esc(t('editor.color.apply'))}" title="${esc(t('editor.color.apply'))}">${icon('check')}</button>
  </div>
  <p class="tcz-note hidden" data-note>${icon('info')}<span>${esc(t('editor.color.noCover'))}</span></p>
</div>`;
  const shell = root.querySelector('[data-shell]');
  const swatch = root.querySelector('[data-swatch]');
  const hexEl = root.querySelector('[data-hex]');
  const srcEl = root.querySelector('[data-src]');
  const previewEl = root.querySelector('[data-preview]');
  const previewCredits = root.querySelector('[data-preview-credits]');
  const tonesBox = root.querySelector('[data-tones]');
  const tonesRow = root.querySelector('[data-tones-row]');
  const autoBtn = root.querySelector('[data-auto]');
  const pickBtn = root.querySelector('[data-pick]');
  const resetBtn = root.querySelector('[data-reset]');
  const field = root.querySelector('[data-field]');
  const hexInput = root.querySelector('[data-hex-input]');
  const applyBtn = root.querySelector('[data-apply]');
  const note = root.querySelector('[data-note]');
  const storedHex = () => {
    const tr = getTrack();
    return tr ? trackColorService.getColor(tr) : null;
  };
  /* Набранный валидный HEX — кандидат: превью и свотч следуют за ним. */
  const candidateHex = stored => normalizeHex(hexInput.value) || stored || null;

  /* ---------- живое превью в скоупе акцента ---------- */
  function paintPreview(hex) {
    const sig = (hex || '') + '|' + currentMode();
    if (sig === previewSig) return;
    previewSig = sig;
    applyAccentVars(previewEl, hex ? buildPalette(hex, currentMode()) : null);
    previewEl.classList.toggle('is-tinted', !!hex);
  }
  function paintCredits() {
    const tr = getTrack();
    const sig = tr ? tr.id + '|' + (tr.artist || '') : 'none';
    if (sig === creditSig) return;
    creditSig = sig;
    previewCredits.innerHTML = tr ? creditsHtml(tr) : '';
  }
  /* ---------- лента оттенков ---------- */
  function renderTones(hex, stored) {
    const c = hex ? parseColor(hex, null) : null;
    if (!c) {
      tonesBox.classList.add('hidden');
      tonesRow.innerHTML = '';
      return;
    }
    tonesRow.innerHTML = TONE_STEPS.map(k => {
      const v = k < 0 ? darken(c, -k) : (k > 0 ? lighten(c, k) : c);
      const h = rgbToHex(v);
      const label = t('editor.color.toneApply', { hex: h });
      return `<button type="button" class="tcz-tone${h === stored ? ' is-active' : ''}" data-tone="${esc(h)}"
        style="background:${esc(h)}" title="${esc(label)}" aria-label="${esc(label)}"></button>`;
    }).join('');
    tonesBox.classList.remove('hidden');
  }
  /* ---------- отрисовка состояния ---------- */
  function paint() {
    if (!alive) return;
    const tr = getTrack();
    const stored = tr ? trackColorService.getColor(tr) : null;
    const src = tr ? trackColorService.sourceOf(tr) : null;
    const cand = candidateHex(stored);
    swatch.classList.toggle('is-empty', !cand);
    swatch.style.background = cand || '';
    hexEl.textContent = cand || '—';
    srcEl.textContent = t(src === 'manual' ? 'editor.color.src.manual'
      : src === 'auto' ? 'editor.color.src.auto'
        : 'editor.color.src.none');
    srcEl.classList.toggle('is-manual', src === 'manual');
    resetBtn.classList.toggle('hidden', src !== 'manual');
    shell.classList.toggle('is-draft', !!cand && cand !== stored);
    paintCredits();
    renderTones(cand, stored);
    paintPreview(cand);
    /* Не перетираем текст, пока пользователь печатает. */
    if (document.activeElement !== hexInput) {
      hexInput.value = stored || '';
      field.classList.remove('is-invalid');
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
    swatch.disabled = busy;
    swatch.setAttribute('aria-label', preview ? t('editor.color.swatchPick') : t('editor.color.hexLabel'));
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
      if (hex) hexInput.value = hex;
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
      if (saved) {
        hexInput.value = saved;
        field.classList.remove('is-invalid');
        toast(t('editor.color.applied', { hex: saved }), 'success');
      } else {
        toast(t('editor.color.invalid'), 'warning');
      }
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
      field.classList.add('is-invalid');
      toast(t('editor.color.invalid'), 'warning');
      return;
    }
    field.classList.remove('is-invalid');
    hexInput.value = hex;
    commitManual(hex);
  }
  async function onReset() {
    const tr = getTrack();
    if (busy || !alive || !tr) return;
    try {
      await trackColorService.clearToAuto(tr);
      if (!alive) return;
      hexInput.value = '';
      toast(t('editor.color.resetDone'), 'info');
      paint(); syncCover();
    } catch (e) {
      console.warn('[ColorZone] reset:', e && e.message);
    }
  }
  /* Свотч: с артом — пипетка, без арта — фокус в HEX (не мёртвая кнопка). */
  function onSwatch() {
    if (busy || !alive) return;
    if (getCoverUrl()) { onPick(); return; }
    hexInput.focus();
    hexInput.select();
  }
  const onToneClick = e => {
    const b = e.target.closest('[data-tone]');
    if (!b || busy || !alive) return;
    commitManual(b.dataset.tone);
  };
  const onHexInput = () => {
    field.classList.remove('is-invalid');
    paint();                       // свотч/превью/оттенки следуют за вводом
  };
  const onHexKey = e => { if (e.key === 'Enter') { e.preventDefault(); onApply(); } };
  swatch.addEventListener('click', onSwatch);
  autoBtn.addEventListener('click', onAuto);
  pickBtn.addEventListener('click', onPick);
  applyBtn.addEventListener('click', onApply);
  resetBtn.addEventListener('click', onReset);
  tonesRow.addEventListener('click', onToneClick);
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
  console.log('[ColorZone] карточка цвета v2 смонтирована (живое превью + оттенки)');
  return {
    refresh,
    destroy() {
      alive = false;
      token++;
      window.removeEventListener('onyx:trackcolor', onColorEvent);
      swatch.removeEventListener('click', onSwatch);
      autoBtn.removeEventListener('click', onAuto);
      pickBtn.removeEventListener('click', onPick);
      applyBtn.removeEventListener('click', onApply);
      resetBtn.removeEventListener('click', onReset);
      tonesRow.removeEventListener('click', onToneClick);
      hexInput.removeEventListener('input', onHexInput);
      hexInput.removeEventListener('keydown', onHexKey);
      applyAccentVars(previewEl, null);   // скоуп снят до сноса карточки
      console.log('[ColorZone] размонтирована');
    },
  };
}
// TODO: Future Enhancement — пресеты недавних цветов и палитра из 2–3 доминант.
export default { createColorZone };