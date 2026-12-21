// js/views/trimmerView.js
/* ============================================================
ONYX · Триммер — оркестратор.
Разбит по ответственности (как editor/ и player/):
trimmer/dom.js        разметка + refs + FORMATS
trimmer/region.js     границы, шаг 0.1/0.5/1/5, −/+ с авто-повтором
trimmer/preview.js    превью начало/конец/целиком + позиция/полоса
trimmer/waveSource.js playableUrl + волна, пересборка после перезаписи
trimmer/saveFlow.js   коммит (overwrite/copy, обложка, ext, плеер)
Здесь только сборка, busy/progress, doTrim/doCancel и cleanup.
Классы и data-атрибуты прежние — CSS не менялся.
ИЗМЕНЕНО (партия W2): формат переехал на общий components/select.js
(инстанс живёт в refs.formatEl). Аксессоры value/disabled сохранили
прежние обращения `refs.formatEl.value` и `refs.formatEl.disabled`,
поэтому логика обрезки не менялась. Единственная правка здесь —
cleanup ОБЯЗАН гасить селект: его dropdown держит document-слушатели
и запись в глобальном реестре открытых меню.
============================================================ */
import router from '../router.js';
import fileService from '../services/fileService.js';
import audioService from '../services/audioService.js';
import { resolveTrack } from '../utils/resolveTrack.js';
import { emptyState } from '../components/emptyState.js';
import { createProgressBar } from '../components/progressBar.js';
import { esc, clamp, fmtTime, trackExt, ensureExt } from '../utils/helpers.js';
import { sanitizeFileName } from '../utils/loader.js';
import { t } from '../utils/strings.js';
import { toast, confirmDialog } from '../components/modal.js';
import { withLock } from '../utils/locks.js';
import { buildTrimmerDom } from './trimmer/dom.js';
import { createRegion } from './trimmer/region.js';
import { createPreview } from './trimmer/preview.js';
import { createWaveSource } from './trimmer/waveSource.js';
import trimSave from './trimmer/saveFlow.js';
const MIN_REGION = 0.05;
function cancelledError() {
const e = new Error('cancelled');
e.code = 'cancelled';
return e;
}
export function mount(outlet, ctx) {
let track = resolveTrack(ctx);
if (!track) {
const el = document.createElement('section');
el.className = 'view';
el.appendChild(emptyState({
icon: 'alert',
title: t('trimmer.notFound'),
actions: [{ label: t('error.home'), kind: 'primary', onClick: () => router.navigate('/library') }],
}));
outlet.appendChild(el);
return () => { el.remove(); };
}
const srcExt = trackExt(track);
const { el, refs } = buildTrimmerDom(track, srcExt);
outlet.appendChild(el);
let duration = track.duration || 0;
let busy = false, alive = true, cancelRequested = false;
let mode = 'copy', resultUrl = null, lastPct = -1;
const bar = createProgressBar(refs.progressBar);
function paintSub() {
refs.sub.textContent = `${track.title || track.name} · ${track.artist || t('library.unknownArtist')}` +
(duration > 0 ? ' · ' + fmtTime(duration) : '');
}
const wave = createWaveSource({
container: refs.wave,
getTrack: () => track,
onReady: d => {
if (!alive) return;
duration = d || duration;
paintSub();
region.reset(duration);
preview.refresh();
},
onRegion: r => region.setRegion(r.start, r.end, true),
});
const region = createRegion({
root: el,
refs,
getDuration: () => duration,
onChange: ({ start, end, fromWave }) => {
if (!fromWave) wave.setRegion(start, end);
if (preview.playing) preview.stop(); else preview.refresh();
},
});
const preview = createPreview({
refs,
getUrl: () => wave.url,
getRegion: () => ({ start: region.start, end: region.end }),
isBusy: () => busy,
});
function syncMode() {
refs.modeBox.querySelectorAll('[data-v]').forEach(b => {
const on = b.dataset.v === mode;
b.classList.toggle('is-active', on);
b.setAttribute('aria-pressed', String(on));
b.disabled = busy;
});
refs.trimLabel.textContent = mode === 'overwrite' ? t('trimmer.trimOverwrite') : t('trimmer.trimCopy');
}
const onMode = e => {
const b = e.target.closest('[data-v]');
if (!b || busy) return;
mode = b.dataset.v;
syncMode();
};
refs.modeBox.addEventListener('click', onMode);
function setProgress(p) {
if (!alive) return;
refs.progressEl.classList.remove('hidden');
const v = clamp(Number(p) || 0, 0, 1);
bar.set(v);
const pct = Math.round(v * 100);
if (pct !== lastPct) { lastPct = pct; refs.progressNum.textContent = pct + '%'; }
}
function setBusy(on) {
busy = on;
if (!alive) return;
refs.trimBtn.disabled = on;
refs.cancelBtn.classList.toggle('hidden', !on);
refs.cancelBtn.disabled = false;
refs.cancelBtn.textContent = t('common.cancel');
refs.formatEl.disabled = on;
refs.nameEl.disabled = on;
syncMode();
region.setBusy(on);
preview.refresh();
}
async function doTrim() {
if (busy || !alive) return;
if (!(duration > 0)) { toast(t('trimmer.waveFail'), 'warning'); return; }
const regionStart = region.start, regionEnd = region.end, regionLen = region.length;
if (regionLen < MIN_REGION) { toast(t('trimmer.tooShort'), 'warning'); return; }
if (mode === 'overwrite') {
const ok = await confirmDialog({
title: t('trimmer.confirmOverwriteTitle'),
text: t('trimmer.confirmOverwriteText'),
confirmLabel: t('editor.overwrite'),
danger: true,
});
if (!ok || !alive) return;
}
preview.stop();
cancelRequested = false;
setBusy(true);
refs.progressLabel.textContent = t('common.loading');
setProgress(0);
let bytes = null;
try {
bytes = await fileService.readBytes(track);
if (!alive) return;
if (cancelRequested) throw cancelledError();
if (!bytes || !bytes.length) { const e = new Error('needRescan'); e.code = 'needRescan'; throw e; }
refs.progressLabel.textContent = audioService.isReady() ? t('trimmer.processing') : t('editor.engineLoading');
const format = refs.formatEl.value;
console.log('[Trimmer] обрезка:', { id: track.id, ext: srcExt, format, start: regionStart, end: regionEnd, mode });
const result = await withLock(track.id, () => audioService.trim({
bytes, ext: srcExt, start: regionStart, end: regionEnd, format,
onProgress: p => setProgress(p),
}));
bytes = null;
if (!alive) return;
if (cancelRequested) throw cancelledError();
if (!result || !(result.bytes instanceof Uint8Array) || !result.bytes.length) {
const e = new Error('emptyResult'); e.code = 'emptyResult'; throw e;
}
const blob = audioService.blobFrom(result.bytes, result.ext);
if (resultUrl) { try { URL.revokeObjectURL(resultUrl); } catch (_) { /* noop */ } }
resultUrl = URL.createObjectURL(blob);
const name = ensureExt(sanitizeFileName(refs.nameEl.value.replace(/\.[^.]+$/, '')), result.ext);
refs.nameEl.value = name;
refs.resultBox.classList.remove('hidden');
refs.resultAudio.src = resultUrl;
refs.downloadBtn.onclick = () => {
fileService.exportBlob(name, blob).catch(e => {
console.error('[Trimmer] экспорт', e);
toast(t('trimmer.fail'), 'error');
});
};
refs.progressLabel.textContent = t('trimmer.stage.commit');
const saved = await trimSave.save({
track, bytes: result.bytes, ext: result.ext, mode, name, duration: regionLen,
});
if (!alive) return;
if (saved.warning === 'extCopyFallback') toast(t('trimmer.extCopyFallback'), 'warning');
else if (saved.warning === 'savedCopyFallback') toast(t('toast.savedCopyFallback'), 'warning');
else if (saved.warning === 'renameUnsupported') toast(t('toast.renameUnsupported'), 'warning');
else if (saved.warning === 'renameFail') toast(t('toast.renameFail'), 'warning');
else if (saved.warning === 'metaSkipped') toast(t('trimmer.metaSkipped'), 'warning');
else if (saved.warning === 'coverUnsupported' || saved.warning === 'coverVerify') toast(t('toast.coverSkipped'), 'warning');
const overwrote = mode === 'overwrite' && saved.warning !== 'savedCopyFallback' && saved.warning !== 'extCopyFallback';
toast(overwrote ? t('trimmer.overwritten') : t('trimmer.savedCopy'), 'success');
if (result.fallback) toast(t('trimmer.fallbackWav'), 'warning');
if (overwrote && saved.finalTrack) {
track = saved.finalTrack;
duration = saved.duration || regionLen;
paintSub();
region.reset(duration);
await wave.load();
}
setProgress(1);
console.log('[Trimmer] результат:', name, blob.size, 'Б', result.fallback ? '(WAV fallback)' : '', mode);
} catch (e) {
const code = String((e && (e.code || e.reason)) || (e && e.message) || e);
if (code === 'cancelled' || /cancelled/i.test(code)) toast(t('trimmer.cancelled'), 'info');
else if (code === 'needRescan') toast(t('player.needRescan'), 'warning');
else if (code === 'tooLarge') toast(t('toast.tooLarge'), 'error');
else { console.error('[Trimmer]', e); toast(t('trimmer.fail'), 'error'); }
if (alive) refs.progressEl.classList.add('hidden');
} finally {
bytes = null;
cancelRequested = false;
if (alive) setBusy(false);
else busy = false;
}
}
function doCancel() {
if (!busy) return;
cancelRequested = true;
refs.cancelBtn.disabled = true;
refs.cancelBtn.textContent = t('trimmer.cancelled');
refs.progressLabel.textContent = t('trimmer.cancelled');
console.log('[Trimmer] отмена по запросу пользователя');
try { audioService.cancel(); }
catch (e) { console.warn('[Trimmer] cancel', e && e.message); }
}
const onBack = () => router.navigate('/track/' + track.id);
refs.back.addEventListener('click', onBack);
refs.trimBtn.addEventListener('click', doTrim);
refs.cancelBtn.addEventListener('click', doCancel);
paintSub();
syncMode();
region.sync();
wave.load();
return () => {
alive = false;
if (busy) { try { audioService.cancel(); } catch (_) { /* noop */ } }
preview.destroy();
region.destroy();
wave.destroy();
bar.destroy();
/* Селект формата держит инстанс dropdown — обязательный destroy. */
try { refs.formatEl.destroy(); } catch (e) { console.warn('[Trimmer] select destroy', e && e.message); }
refs.modeBox.removeEventListener('click', onMode);
refs.back.removeEventListener('click', onBack);
refs.trimBtn.removeEventListener('click', doTrim);
refs.cancelBtn.removeEventListener('click', doCancel);
refs.downloadBtn.onclick = null;
if (resultUrl) { try { URL.revokeObjectURL(resultUrl); } catch (_) { /* noop */ } }
el.remove();
console.log('[Trimmer] экран закрыт, ресурсы освобождены');
};
}
export default { mount };