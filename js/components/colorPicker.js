// js/components/colorPicker.js
/* ============================================================
ONYX · Пипетка: выбор цвета с обложки.
Основной путь — canvas-сэмплер: тап/ведение по обложке берёт
пиксель (getImageData), живой свотч + HEX, прицел на transform.
EyeDropper API — прогрессивное улучшение (desktop Chromium);
в Android WebView его нет, поэтому кнопка скрыта автоматически.
Клавиатура: стрелки двигают точку сэмплирования (Shift ×10).
Контракт: openColorPicker({imageUrl, initialHex}) → Promise
<'#RRGGBB'|null> (null = отмена/закрытие/системный Back).
URL принадлежит конвейеру обложек — модуль его НЕ ревокает.
Декод — utils/image.js (bitmap → <img> fallback, без утечек).
============================================================ */
import { openModal, toast } from './modal.js';
import { icon } from '../utils/icons.js';
import { esc, clamp } from '../utils/helpers.js';
import { t } from '../utils/strings.js';
import { decodeImage } from '../utils/image.js';
import { normalizeHex, rgbToHex } from '../utils/accentPalette.js';

const MAX_SIDE = 1024;   // потолок разрешения сэмплера (точность vs память)

/**
* @param {{imageUrl:string, initialHex?:string|null, title?:string}} o
* @returns {Promise<string|null>} '#RRGGBB' при «Применить», иначе null
*/
export function openColorPicker({ imageUrl, initialHex = null, title = null } = {}) {
if (!imageUrl) {
console.warn('[ColorPicker] нет URL обложки — пипетка не открыта');
toast(t('picker.fail'), 'warning');
return Promise.resolve(null);
}
return new Promise(resolve => {
let done = false;
const finish = v => { if (!done) { done = true; resolve(v); } };

let alive = true;
let ready = false;
let dragging = false;
let current = normalizeHex(initialHex);
let lastPoint = null;

const body = document.createElement('div');
body.className = 'cpick';
body.innerHTML = `
<div class="cpick-stage" data-stage>
<canvas class="cpick-canvas" data-canvas tabindex="0" aria-label="${esc(t('picker.hint'))}"></canvas>
<i class="cpick-dot hidden" data-dot aria-hidden="true"></i>
</div>
<div class="cpick-readout">
<span class="cpick-swatch" data-swatch></span>
<b class="cpick-hex mono" data-hex>—</b>
<button type="button" class="btn btn-s cpick-sys hidden" data-sys>${icon('eyedropper')}<span>${esc(t('picker.system'))}</span></button>
</div>
<p class="form-hint muted">${esc(t('picker.hint'))}</p>`;

const stage = body.querySelector('[data-stage]');
const canvas = body.querySelector('[data-canvas]');
const dot = body.querySelector('[data-dot]');
const swatch = body.querySelector('[data-swatch]');
const hexEl = body.querySelector('[data-hex]');
const sysBtn = body.querySelector('[data-sys]');
const ctx = canvas.getContext('2d', { willReadFrequently: true });

const m = openModal({
title: title || t('picker.title'),
body,
actions: [
{ label: t('common.cancel'), kind: 'ghost', onClick: close => close() },
{ label: t('picker.apply'), kind: 'primary', onClick: close => { finish(current); close(); } },
],
onClose: () => { alive = false; finish(null); },
});
const applyBtn = m.el.querySelector('.modal-actions .btn-primary');

function setCurrent(hex) {
if (!hex) return;
current = hex;
swatch.style.background = hex;
hexEl.textContent = hex;
if (applyBtn) applyBtn.disabled = false;
}
if (current) setCurrent(current);
else if (applyBtn) applyBtn.disabled = true;

/** Прицел в координатах stage; позиция только transform. */
function placeDot(x, y) {
try {
const cr = canvas.getBoundingClientRect();
const sr = stage.getBoundingClientRect();
const px = (cr.left - sr.left) + ((x + 0.5) / canvas.width) * cr.width;
const py = (cr.top - sr.top) + ((y + 0.5) / canvas.height) * cr.height;
dot.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -50%)`;
dot.classList.remove('hidden');
} catch (_) { /* noop */ }
}

function sampleAt(cx, cy) {
if (!ready || !alive) return;
const x = clamp(Math.round(cx), 0, canvas.width - 1);
const y = clamp(Math.round(cy), 0, canvas.height - 1);
let d;
try { d = ctx.getImageData(x, y, 1, 1).data; }
catch (e) { console.warn('[ColorPicker] getImageData:', e && e.message); return; }
lastPoint = { x, y };
setCurrent(rgbToHex({ r: d[0], g: d[1], b: d[2] }));
placeDot(x, y);
}

/* ---------- pointer: тап и ведение по обложке ---------- */
const toInternal = e => {
const r = canvas.getBoundingClientRect();
return {
x: ((e.clientX - r.left) / Math.max(1, r.width)) * canvas.width,
y: ((e.clientY - r.top) / Math.max(1, r.height)) * canvas.height,
};
};
const onDown = e => {
if (!ready) return;
dragging = true;
try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
const p = toInternal(e);
sampleAt(p.x, p.y);
e.preventDefault();
};
const onMove = e => {
if (!dragging || !ready) return;
const p = toInternal(e);
sampleAt(p.x, p.y);
};
const onUp = () => { dragging = false; };
canvas.addEventListener('pointerdown', onDown);
canvas.addEventListener('pointermove', onMove);
canvas.addEventListener('pointerup', onUp);
canvas.addEventListener('pointercancel', onUp);

/* ---------- клавиатура: стрелки двигают точку ---------- */
const onKey = e => {
if (!ready) return;
const step = e.shiftKey ? 10 : 1;
const p = lastPoint || { x: canvas.width >> 1, y: canvas.height >> 1 };
let { x, y } = p;
if (e.key === 'ArrowLeft') x -= step;
else if (e.key === 'ArrowRight') x += step;
else if (e.key === 'ArrowUp') y -= step;
else if (e.key === 'ArrowDown') y += step;
else return;
e.preventDefault();
sampleAt(x, y);
};
canvas.addEventListener('keydown', onKey);

/* ---------- EyeDropper: только где реально есть API ---------- */
if ('EyeDropper' in window) {
sysBtn.classList.remove('hidden');
sysBtn.addEventListener('click', async () => {
try {
const res = await new window.EyeDropper().open();
if (!alive) return;
const hex = normalizeHex(res && res.sRGBHex);
if (hex) { setCurrent(hex); dot.classList.add('hidden'); }
} catch (e) {
if (e && e.name === 'AbortError') return; // пользователь отменил системную пипетку
console.warn('[ColorPicker] EyeDropper:', e && e.message);
}
});
}

/* ---------- загрузка обложки на canvas ---------- */
(async () => {
try {
const res = await fetch(imageUrl);
if (!res.ok) throw new Error('HTTP ' + res.status);
const blob = await res.blob();
const bmp = await decodeImage(blob);
if (!alive) { try { if (bmp.close) bmp.close(); } catch (_) { /* noop */ } return; }
const sw = bmp.width || bmp.naturalWidth, sh = bmp.height || bmp.naturalHeight;
if (!sw || !sh) throw new Error('noDims');
const k = Math.min(1, MAX_SIDE / Math.max(sw, sh));
canvas.width = Math.max(1, Math.round(sw * k));
canvas.height = Math.max(1, Math.round(sh * k));
ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
try { if (bmp.close) bmp.close(); } catch (_) { /* noop */ }
ready = true;
if (!current) sampleAt(canvas.width / 2, canvas.height / 2);
else if (lastPoint) placeDot(lastPoint.x, lastPoint.y);
console.log('[ColorPicker] обложка готова:', canvas.width + '×' + canvas.height);
} catch (e) {
console.warn('[ColorPicker] обложка не загружена:', e && e.message);
if (!alive) return;
toast(t('picker.fail'), 'error');
stage.innerHTML = `<p class="form-hint muted">${esc(t('picker.fail'))}</p>`;
}
})();

console.log('[ColorPicker] открыт');
});
}

// TODO: Future Enhancement — лупа-увеличение вокруг пальца для точного пикселя.
export default { openColorPicker };