// js/views/trimmer/region.js
/* ============================================================
ONYX · Границы фрагмента: слайдеры + точный сдвиг.
Выделено из trimmerView. Владеет start/end/step, красит подписи
(с десятыми — helpers.fmtTimeFine), рисует чипы шага и держит
кнопки −/+ с авто-повтором при удержании.
НОВОЕ (фикс): MIN-зазор clampится с обеих сторон, значения
округляются до 3 знаков — повторный шаг 0.1 не накапливает
float-дрейф. onChange сообщает {start,end,fromWave}: оркестратор
двигает волну и останавливает неактуальное превью.
============================================================ */
import { esc, fmtTime, fmtTimeFine, clamp, paintRange } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';

const STEPS = [0.1, 0.5, 1, 5];
const MIN_REGION = 0.05;
const HOLD_DELAY_MS = 420;
const HOLD_REPEAT_MS = 110;

const round3 = v => Math.round((Number(v) || 0) * 1000) / 1000;
const secLabel = v => t('trimmer.seconds', { n: String(v).replace('.', ',') });

export function createRegion({ root, refs, getDuration, onChange = () => {} }) {
let start = 0, end = 0, step = 1, busy = false, alive = true;
const holdStops = [];
const unbinds = [];

function renderSteps() {
refs.stepBox.innerHTML = STEPS.map(v =>
`<button type="button" class="chip${v === step ? ' is-active' : ''}" data-step-v="${v}" aria-pressed="${v === step}"><span>${esc(secLabel(v))}</span></button>`
).join('');
}

function syncNudgeLabels() {
for (const b of refs.nudges) {
const [which, dirRaw] = b.dataset.nudge.split(':');
const dir = Number(dirRaw);
const label = `${t(which === 'start' ? 'trimmer.start' : 'trimmer.end')}: ` +
t(dir < 0 ? 'trimmer.nudge.back' : 'trimmer.nudge.fwd', { n: secLabel(step) });
b.setAttribute('aria-label', label);
b.title = label;
b.disabled = busy || !getDuration();
const n = b.querySelector('[data-nudge-n]');
if (n) n.textContent = String(step).replace('.', ',');
}
}

function sync() {
const duration = getDuration();
refs.startLabel.textContent = fmtTime(start);
refs.endLabel.textContent = fmtTime(end);
refs.regionLen.textContent = fmtTimeFine(Math.max(0, end - start));
refs.fineStart.textContent = fmtTimeFine(start);
refs.fineEnd.textContent = fmtTimeFine(end);
if (duration > 0) {
refs.startEl.value = String(start / duration * 100);
refs.endEl.value = String(end / duration * 100);
paintRange(refs.startEl, Number(refs.startEl.value));
paintRange(refs.endEl, Number(refs.endEl.value));
}
refs.startEl.disabled = busy || !duration;
refs.endEl.disabled = busy || !duration;
syncNudgeLabels();
}

function setRegion(s, e, fromWave = false) {
const duration = getDuration();
if (!duration || !alive) return;
start = round3(clamp(s, 0, duration));
end = round3(clamp(e, start, duration));
if (end - start < MIN_REGION) end = round3(Math.min(duration, start + MIN_REGION));
sync();
try { onChange({ start, end, fromWave }); }
catch (err) { console.warn('[TrimRegion] onChange', err && err.message); }
}

function nudge(which, dir) {
const duration = getDuration();
if (!duration || busy || !alive) return;
const d = dir * step;
if (which === 'start') setRegion(clamp(start + d, 0, Math.max(0, end - MIN_REGION)), end);
else setRegion(start, clamp(end + d, start + MIN_REGION, duration));
}

/* --- слайдеры --- */
const onStart = () => setRegion(getDuration() * Number(refs.startEl.value) / 100, end);
const onEnd = () => setRegion(start, getDuration() * Number(refs.endEl.value) / 100);
refs.startEl.addEventListener('input', onStart);
refs.endEl.addEventListener('input', onEnd);
unbinds.push(() => {
refs.startEl.removeEventListener('input', onStart);
refs.endEl.removeEventListener('input', onEnd);
});

/* --- чипы шага --- */
const onStep = e => {
const b = e.target.closest('[data-step-v]');
if (!b) return;
const v = Number(b.dataset.stepV);
if (!v || v === step) return;
step = v;
renderSteps();
syncNudgeLabels();
};
refs.stepBox.addEventListener('click', onStep);
unbinds.push(() => refs.stepBox.removeEventListener('click', onStep));

/* --- −/+ с авто-повтором при удержании --- */
function bindNudge(btn) {
const [which, dirRaw] = btn.dataset.nudge.split(':');
const dir = Number(dirRaw);
const fire = () => nudge(which, dir);
let delay = 0, repeat = 0;
const stop = () => {
if (delay) { clearTimeout(delay); delay = 0; }
if (repeat) { clearInterval(repeat); repeat = 0; }
};
const onDown = e => {
if (btn.disabled) return;
if (e.pointerType === 'mouse' && e.button !== 0) return;
fire();
stop();
delay = setTimeout(() => { repeat = setInterval(fire, HOLD_REPEAT_MS); }, HOLD_DELAY_MS);
};
const onKey = e => {
if (btn.disabled) return;
if (e.key !== 'Enter' && e.key !== ' ') return;
e.preventDefault();
fire();
};
btn.addEventListener('pointerdown', onDown);
btn.addEventListener('pointerup', stop);
btn.addEventListener('pointercancel', stop);
btn.addEventListener('pointerleave', stop);
btn.addEventListener('keydown', onKey);
holdStops.push(stop);
return () => {
stop();
btn.removeEventListener('pointerdown', onDown);
btn.removeEventListener('pointerup', stop);
btn.removeEventListener('pointercancel', stop);
btn.removeEventListener('pointerleave', stop);
btn.removeEventListener('keydown', onKey);
};
}
refs.nudges.forEach(b => unbinds.push(bindNudge(b)));

const stopAllHolds = () => holdStops.forEach(fn => { try { fn(); } catch (_) { /* noop */ } });
window.addEventListener('pointerup', stopAllHolds);
window.addEventListener('pointercancel', stopAllHolds);

renderSteps();
sync();
console.log('[TrimRegion] границы готовы (шаг 1 с, авто-повтор при удержании)');

return {
get start() { return start; },
get end() { return end; },
get length() { return Math.max(0, end - start); },
get step() { return step; },
setRegion,
reset(duration) { setRegion(0, duration || getDuration()); },
sync,
setBusy(on) { busy = !!on; sync(); },
destroy() {
alive = false;
stopAllHolds();
unbinds.forEach(fn => { try { fn(); } catch (_) { /* noop */ } });
window.removeEventListener('pointerup', stopAllHolds);
window.removeEventListener('pointercancel', stopAllHolds);
},
};
}

export default { createRegion };