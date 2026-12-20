// js/views/player/progress.js
/* ============================================================
ONYX · Перемотка полного плеера — на общих PlaybackClock.
Заполнение и carrier'ы едут на CSS-переменной --pv-p, все
потребители анимируют только transform, layout на кадр нет.
Время — раз в секунду, не на кадр.
Drag/клавиатура: локальный предпросмотр, commit → seek + resync.

ГЕЙТ СВЕЧЕНИЯ УПРОЩЁН.
Прежняя версия мерила ширину дорожки (ResizeObserver + resize +
density) и гасила хвост пропорционально закрашенному отрезку —
это НЕ убирало ореол за левым краем, а лишь делало его тусклее.
Теперь геометрию держит CSS: мягкий слой обрезан клипом ровно по
краям дорожки (player-controls.css), поэтому замер не нужен.
Здесь остался один безразмерный гейт --pv-tip: нет позиции /
трек доигран — свечения нет. Он квантуется в 50 шагов и
пишется только при изменении; перетаскивание обновляет его так
же, как обычные кадры, чтобы свет не отставал от пальца.
============================================================ */
import store from '../../store.js';
import { fmtTime, clamp } from '../../utils/helpers.js';
import * as cmd from './adapter.js';
import * as clock from '../../utils/playbackClock.js';

const GATE_STEP = 50;

export function createProgress(refs) {
clock.init();
const P = () => store.get().player;
let dragging = false, lastCurSec = -1, lastDur = -1, lastTip = -1;

const quant = v => Math.round(clamp(Number(v) || 0, 0, 1) * GATE_STEP) / GATE_STEP;

/* Нет позиции / финиш — свечения нет; в середине гейт полный. */
function setGates(f) {
const tip = quant(Math.min(f * 120, (1 - f) * 40));
if (tip === lastTip) return;
lastTip = tip;
refs.progress.style.setProperty('--pv-tip', String(tip));
}

function paint(v) {
if (dragging) return;
const d = P().duration || 0;
const f = d > 0 ? clamp(v / d, 0, 1) : 0;
refs.progress.style.setProperty('--pv-p', String(f));
setGates(f);
const sec = Math.floor(v);
if (sec !== lastCurSec) {
lastCurSec = sec;
refs.cur.textContent = fmtTime(v);
refs.seek.value = String(Math.round(f * 1000));
}
if (d !== lastDur) {
lastDur = d;
refs.dur.textContent = fmtTime(d);
}
}

/* - Drag - */
const onDown = () => {
dragging = true;
refs.seekWrap.classList.add('is-dragging');
};

const onInput = () => {
dragging = true;
const pct = Number(refs.seek.value) / 1000;
const sec = (P().duration || 0) * pct;
refs.progress.style.setProperty('--pv-p', String(pct));
setGates(pct);
refs.cur.textContent = fmtTime(sec);
refs.bubble.hidden = false;
refs.bubble.textContent = fmtTime(sec);
refs.bubble.style.setProperty('--pv-bubble-x', String(pct));
};

const onChange = () => {
const pct = Number(refs.seek.value) / 1000;
const sec = (P().duration || 0) * pct;
dragging = false;
refs.seekWrap.classList.remove('is-dragging');
refs.bubble.hidden = true;
lastCurSec = -1;
try { cmd.seek(sec); }
catch (e) { console.warn('[PlayerScreen] seek', e && e.message); }
clock.resync(sec);
paint(sec);
};

refs.seek.addEventListener('pointerdown', onDown);
refs.seek.addEventListener('input', onInput);
refs.seek.addEventListener('change', onChange);

const unFrame = clock.onFrame(paint);
paint(clock.position());

/* TODO: Future Enhancement — мини-waveform вместо дорожки:
пики уже считает триммер, кэш в IndexedDB. */
return {
destroy() {
if (typeof unFrame === 'function') unFrame();
refs.seek.removeEventListener('pointerdown', onDown);
refs.seek.removeEventListener('input', onInput);
refs.seek.removeEventListener('change', onChange);
}
};
}

export default { createProgress };