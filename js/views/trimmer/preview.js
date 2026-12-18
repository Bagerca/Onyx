// js/views/trimmer/preview.js
/* ============================================================
ONYX · Превью фрагмента: начало / конец / целиком.
Выделено из trimmerView. «Конец» проигрывает последние N секунд
выделения и останавливается ровно на правой границе — слышно,
как обрывается обрезка (главная боль прежней версии: конец
проверить было нельзя). «Начало» — первые N секунд, «Целиком» —
весь фрагмент. Длина отрывка 3/5/10 с.
Живая позиция + полоса (components/progressBar, только transform),
авто-стоп по границе и по событию ended, полная очистка Audio.
Смена вида/длины во время игры перезапускает превью сразу.
============================================================ */
import { esc, clamp, fmtTimeFine } from '../../utils/helpers.js';
import { createProgressBar } from '../../components/progressBar.js';
import { toast } from '../../components/modal.js';
import { t } from '../../utils/strings.js';

const MODES = [
['start', 'trimmer.preview.start'],
['tail', 'trimmer.preview.tail'],
['full', 'trimmer.preview.full'],
];
const LENS = [3, 5, 10];
const TICK_MS = 60;
const METADATA_TIMEOUT_MS = 4000;

const secLabel = v => t('trimmer.seconds', { n: String(v).replace('.', ',') });

export function createPreview({ refs, getUrl, getRegion, isBusy = () => false }) {
let mode = 'start', len = 5;
let audio = null, timer = null, playing = false;
let from = 0, to = 0, alive = true;
const bar = createProgressBar(refs.previewBar);

function span() {
const { start, end } = getRegion();
const total = Math.max(0, end - start);
if (mode === 'full' || !(total > 0)) return { from: start, to: end };
const n = Math.min(len, total);
if (mode === 'tail') return { from: Math.max(start, end - n), to: end };
return { from: start, to: Math.min(end, start + n) };
}

function renderChips() {
refs.pmodeBox.innerHTML = MODES.map(([k, key]) =>
`<button type="button" class="chip${mode === k ? ' is-active' : ''}" data-pmode-v="${k}" aria-pressed="${mode === k}"><span>${esc(t(key))}</span></button>`
).join('');
refs.plenBox.innerHTML = LENS.map(n =>
`<button type="button" class="chip${len === n ? ' is-active' : ''}" data-plen-v="${n}" aria-pressed="${len === n}"><span>${esc(secLabel(n))}</span></button>`
).join('');
}

function syncUi() {
if (!alive) return;
const { start, end } = getRegion();
refs.previewBox.classList.toggle('is-playing', playing);
refs.plenBox.classList.toggle('hidden', mode === 'full');
refs.stopBtn.disabled = !playing;
refs.previewBtn.disabled = isBusy() || !getUrl() || !(end > start);
const hintKey = mode === 'tail' ? 'trimmer.preview.hintTail'
: mode === 'full' ? 'trimmer.preview.hintFull'
: 'trimmer.preview.hintStart';
refs.previewHint.textContent = mode === 'full' ? t(hintKey) : t(hintKey, { n: secLabel(len) });
if (!playing) {
const s = span();
refs.previewTime.textContent = `${fmtTimeFine(s.from)} / ${fmtTimeFine(s.to)}`;
bar.set(0);
}
}

function paintPos(pos) {
const total = Math.max(0.001, to - from);
bar.set(clamp((pos - from) / total, 0, 1));
refs.previewTime.textContent = `${fmtTimeFine(pos)} / ${fmtTimeFine(to)}`;
}

function stop() {
if (timer) { clearInterval(timer); timer = null; }
if (audio) {
try {
audio.onloadedmetadata = null;
audio.onerror = null;
audio.onended = null;
audio.pause();
audio.removeAttribute('src');
audio.load();
} catch (_) { /* noop */ }
audio = null;
}
playing = false;
syncUi();
}

async function play() {
stop();
const url = getUrl();
if (!url || !alive || isBusy()) return;
const s = span();
if (!(s.to > s.from)) { toast(t('trimmer.tooShort'), 'warning'); return; }
from = s.from; to = s.to;
const a = new Audio(url);
a.preload = 'auto';
audio = a;
try {
await new Promise((resolve, reject) => {
if (a.readyState >= 1) return resolve();
a.onloadedmetadata = () => resolve();
a.onerror = () => reject(new Error('previewLoad'));
setTimeout(resolve, METADATA_TIMEOUT_MS);
});
if (!alive || audio !== a) return;
const limit = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : to;
a.currentTime = clamp(from, 0, Math.max(0, limit - 0.05));
a.onended = () => stop();
await a.play();
} catch (e) {
console.warn('[TrimPreview] не запустилось:', e && e.message);
toast(t('player.loadError'), 'error');
stop();
return;
}
if (!alive || audio !== a) return;
playing = true;
syncUi();
paintPos(a.currentTime || from);
console.log('[TrimPreview]', mode, fmtTimeFine(from), '→', fmtTimeFine(to));
timer = setInterval(() => {
if (!audio) return;
const pos = audio.currentTime || 0;
paintPos(Math.min(pos, to));
if (pos >= to - 0.02) stop();
}, TICK_MS);
}

const onMode = e => {
const b = e.target.closest('[data-pmode-v]');
if (!b || b.dataset.pmodeV === mode) return;
mode = b.dataset.pmodeV;
renderChips();
if (playing) play(); else syncUi();
};
const onLen = e => {
const b = e.target.closest('[data-plen-v]');
if (!b) return;
const n = Number(b.dataset.plenV);
if (!n || n === len) return;
len = n;
renderChips();
if (playing) play(); else syncUi();
};
refs.pmodeBox.addEventListener('click', onMode);
refs.plenBox.addEventListener('click', onLen);
refs.previewBtn.addEventListener('click', play);
refs.stopBtn.addEventListener('click', stop);

renderChips();
syncUi();

return {
play,
stop,
refresh: syncUi,
get playing() { return playing; },
get mode() { return mode; },
destroy() {
alive = false;
stop();
bar.destroy();
refs.pmodeBox.removeEventListener('click', onMode);
refs.plenBox.removeEventListener('click', onLen);
refs.previewBtn.removeEventListener('click', play);
refs.stopBtn.removeEventListener('click', stop);
},
};
}

export default { createPreview };