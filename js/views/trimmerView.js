// js/views/trimmerView.js
/* ============================================================
ONYX · Триммер: waveform + region handles, превью фрагмента,
обрезка с прогрессом и РАБОЧЕЙ отменой, экспорт.
УНИФИКАЦИЯ:
· resolveTrack — общий utils/resolveTrack.js;
· расширение трека — helpers.trackExt; имя файла — helpers.ensureExt;
· заполнение слайдеров — helpers.paintRange;
· пустое состояние — components/emptyState.js;
· прогресс — components/progressBar.js (transform + отсечка
  повторов; проценты пишутся только при смене целого значения).
Классы trimmer-* со стилями в trimmer.css. Поведение обрезки,
отмены и per-track lock не менялось.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import fileService from '../services/fileService.js';
import audioService from '../services/audioService.js';
import { createWaveform } from '../components/waveform.js';
import { resolveTrack } from '../utils/resolveTrack.js';
import { emptyState } from '../components/emptyState.js';
import { createProgressBar } from '../components/progressBar.js';
import { icon } from '../utils/icons.js';
import { $, esc, fmtTime, clamp, trackExt, ensureExt, paintRange } from '../utils/helpers.js';
import { sanitizeFileName, readCssVar } from '../utils/loader.js';
import { t } from '../utils/strings.js';
import { toast } from '../components/modal.js';
import { withLock } from '../utils/locks.js';

const FORMATS = [
  ['source', null],
  ['mp3', 'MP3'],
  ['wav', 'WAV'],
  ['m4a', 'M4A (AAC)'],
  ['ogg', 'OGG'],
  ['flac', 'FLAC'],
];

function cancelledError() {
  const e = new Error('cancelled');
  e.code = 'cancelled';
  return e;
}

export function mount(outlet, ctx) {
  const track = resolveTrack(ctx);
  const view = document.createElement('section');
  view.className = 'view';
  if (!track) {
    view.appendChild(emptyState({
      icon: 'alert',
      title: t('trimmer.notFound'),
      actions: [{ label: t('error.home'), kind: 'primary', onClick: () => router.navigate('/library') }],
    }));
    outlet.appendChild(view);
    return () => { view.remove(); };
  }
  const srcExt = trackExt(track);
  let wave = null, audioUrl = null, duration = track.duration || 0, start = 0, end = duration || 0;
  let preview = null, previewTimer = null, resultUrl = null;
  let busy = false, alive = true, cancelRequested = false;
  view.innerHTML = `
<header class="view-head">
<button class="icon-btn" data-back>${icon('back')}</button>
<div class="grow"><h1 class="view-title">${esc(t('trimmer.title'))}</h1><div class="view-sub">${esc(track.title)} · ${esc(track.artist || '')}</div></div>
</header>
<div class="view-scroll trimmer-scroll">
<div class="card">
<div class="card-title">${esc(t('trimmer.waveform'))}</div>
<div class="trimmer-wave" data-wave><div class="empty-text">${esc(t('common.loading'))}</div></div>
<div class="trimmer-times"><span data-start-label>0:00</span><span class="muted" data-len></span><span data-end-label>—:—</span></div>
<div class="trimmer-sliders">
<label class="field"><span class="field-label">${esc(t('trimmer.start'))}</span><input class="range" data-start type="range" min="0" max="100" step="0.01" value="0"></label>
<label class="field"><span class="field-label">${esc(t('trimmer.end'))}</span><input class="range" data-end type="range" min="0" max="100" step="0.01" value="100"></label>
</div>
<div class="trimmer-preview">
<button class="btn btn-s" data-preview>${icon('play')}<span>${esc(t('trimmer.preview'))}</span></button>
<button class="btn btn-s btn-ghost" data-stop>${icon('pause')}<span>${esc(t('common.pause'))}</span></button>
<span class="muted mono" data-region-len></span>
</div>
</div>
<div class="card">
<div class="card-title">${esc(t('trimmer.export'))}</div>
<div class="trimmer-fields">
<label class="field"><span class="field-label">${esc(t('editor.fileName'))}</span><input class="input" data-name value="${esc(ensureExt(sanitizeFileName((track.title || 'track') + ' (trim)'), srcExt))}" autocomplete="off" spellcheck="false"></label>
<label class="field"><span class="field-label">${esc(t('trimmer.format'))}</span>
<select class="select" data-format>${FORMATS.map(([v, label]) => `<option value="${v}">${esc(label || t('trimmer.formatSource'))}</option>`).join('')}</select></label>
</div>
<div class="trimmer-progress hidden" data-progress>
<div class="scan-banner-top"><span class="loader-squares"><i></i><i></i><i></i></span><span data-progress-label>${esc(t('trimmer.processing'))}</span><span class="num" data-progress-num>0%</span></div>
<div class="scan-bar"><i data-progress-bar></i></div>
</div>
<div class="trimmer-actions">
<button class="btn btn-primary" data-trim>${icon('scissors')}<span>${esc(t('trimmer.trim'))}</span></button>
<button class="btn btn-ghost hidden" data-cancel-trim>${esc(t('common.cancel'))}</button>
</div>
</div>
<div class="card hidden" data-result>
<div class="card-title">${esc(t('trimmer.result'))}</div>
<audio controls data-result-audio style="width:100%"></audio>
<div class="trimmer-actions"><button class="btn btn-primary" data-download>${icon('download')}<span>${esc(t('trimmer.download'))}</span></button></div>
</div>
</div>`;
  outlet.appendChild(view);
  const startEl = $('[data-start]', view), endEl = $('[data-end]', view);
  const trimBtn = $('[data-trim]', view), cancelBtn = $('[data-cancel-trim]', view);
  const nameEl = $('[data-name]', view), formatEl = $('[data-format]', view);
  const progressEl = $('[data-progress]', view), progressBar = $('[data-progress-bar]', view);
  const progressNum = $('[data-progress-num]', view), progressLabel = $('[data-progress-label]', view);
  const resultBox = $('[data-result]', view), resultAudio = $('[data-result-audio]', view);
  const downloadBtn = $('[data-download]', view);
  const bar = createProgressBar(progressBar);
  let lastPct = -1;

  function syncLabels() {
    $('[data-start-label]', view).textContent = fmtTime(start);
    $('[data-end-label]', view).textContent = fmtTime(end);
    $('[data-region-len]', view).textContent = fmtTime(Math.max(0, end - start));
    $('[data-len]', view).textContent = fmtTime(duration);
    if (duration > 0) {
      startEl.value = String(start / duration * 100);
      endEl.value = String(end / duration * 100);
      paintRange(startEl, Number(startEl.value));
      paintRange(endEl, Number(endEl.value));
    }
  }

  function setRegion(s, e, fromWave = false) {
    if (!duration) return;
    start = clamp(s, 0, duration);
    end = clamp(e, start, duration);
    if (end - start < 0.05) end = Math.min(duration, start + 0.05);
    syncLabels();
    if (!fromWave && wave) wave.setRegion(start, end);
  }

  const onStart = () => setRegion(duration * Number(startEl.value) / 100, end);
  const onEnd = () => setRegion(start, duration * Number(endEl.value) / 100);
  startEl.addEventListener('input', onStart);
  endEl.addEventListener('input', onEnd);
  const onBack = () => router.navigate('/track/' + track.id);
  $('[data-back]', view).addEventListener('click', onBack);

  function stopPreview() {
    if (previewTimer) { clearInterval(previewTimer); previewTimer = null; }
    if (preview) {
      try {
        preview.onloadedmetadata = null;
        preview.onerror = null;
        preview.pause();
        preview.removeAttribute('src');
        preview.load();
      } catch (_) { /* noop */ }
      preview = null;
    }
  }

  async function playPreview() {
    stopPreview();
    if (!audioUrl || !alive) return;
    const a = new Audio(audioUrl);
    a.preload = 'auto';
    preview = a;
    try {
      await new Promise((resolve, reject) => {
        if (a.readyState >= 1) return resolve();
        a.onloadedmetadata = () => resolve();
        a.onerror = () => reject(new Error('previewLoad'));
        setTimeout(resolve, 4000); // не держим ожидание вечно
      });
      if (!alive || preview !== a) return;
      const limit = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : duration;
      a.currentTime = clamp(start, 0, Math.max(0, limit - 0.05));
      await a.play();
    } catch (e) {
      console.warn('[Trimmer] превью не запустилось:', e && e.message);
      toast(t('player.loadError'), 'error');
      stopPreview();
      return;
    }
    previewTimer = setInterval(() => {
      if (preview && preview.currentTime >= end) {
        preview.pause();
        try { preview.currentTime = start; } catch (_) { /* noop */ }
      }
    }, 80);
  }

  const onStop = () => stopPreview();
  $('[data-preview]', view).addEventListener('click', playPreview);
  $('[data-stop]', view).addEventListener('click', onStop);

  function setProgress(p) {
    if (!alive) return;
    progressEl.classList.remove('hidden');
    const v = clamp(Number(p) || 0, 0, 1);
    bar.set(v);
    const pct = Math.round(v * 100);
    if (pct !== lastPct) { lastPct = pct; progressNum.textContent = pct + '%'; }
  }

  function setBusy(on) {
    busy = on;
    if (!alive) return;
    trimBtn.disabled = on;
    cancelBtn.classList.toggle('hidden', !on);
    cancelBtn.disabled = false;
    cancelBtn.textContent = t('common.cancel');
  }

  async function doTrim() {
    if (busy || !alive) return;
    if (!(duration > 0)) { toast(t('trimmer.waveFail'), 'warning'); return; }
    if (end - start < 0.05) { toast(t('trimmer.tooShort'), 'warning'); return; }
    cancelRequested = false;
    setBusy(true);
    progressLabel.textContent = t('common.loading');
    setProgress(0);
    let bytes = null;
    try {
      bytes = await fileService.readBytes(track);
      if (!alive) return;
      if (cancelRequested) throw cancelledError();
      if (!bytes || !bytes.length) { const e = new Error('needRescan'); e.code = 'needRescan'; throw e; }
      progressLabel.textContent = audioService.isReady() ? t('trimmer.processing') : t('editor.engineLoading');
      const format = formatEl.value;
      console.log('[Trimmer] обрезка:', { id: track.id, ext: srcExt, format, start, end });
      const result = await withLock(track.id, () => audioService.trim({
        bytes, ext: srcExt, start, end, format,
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
      const name = ensureExt(sanitizeFileName(nameEl.value.replace(/\.[^.]+$/, '')), result.ext);
      nameEl.value = name;
      resultBox.classList.remove('hidden');
      resultAudio.src = resultUrl;
      downloadBtn.onclick = () => {
        fileService.exportBlob(name, blob).catch(e => {
          console.error('[Trimmer] экспорт', e);
          toast(t('trimmer.fail'), 'error');
        });
      };
      progressLabel.textContent = t('trimmer.processing');
      setProgress(1);
      toast(result.fallback ? t('trimmer.fallbackWav') : t('trimmer.done'), 'success');
      console.log('[Trimmer] результат:', name, blob.size, 'Б', result.fallback ? '(WAV fallback)' : '');
    } catch (e) {
      const code = String((e && (e.code || e.reason)) || (e && e.message) || e);
      if (code === 'cancelled' || /cancelled/i.test(code)) {
        toast(t('trimmer.cancelled'), 'info');
      } else if (code === 'needRescan') {
        toast(t('player.needRescan'), 'warning');
      } else if (code === 'tooLarge') {
        toast(t('toast.tooLarge'), 'error');
      } else {
        console.error('[Trimmer]', e);
        toast(t('trimmer.fail'), 'error');
      }
      if (alive) progressEl.classList.add('hidden');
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
    cancelBtn.disabled = true;
    cancelBtn.textContent = t('trimmer.cancelled');
    progressLabel.textContent = t('trimmer.cancelled');
    console.log('[Trimmer] отмена по запросу пользователя');
    try { audioService.cancel(); }
    catch (e) { console.warn('[Trimmer] cancel', e && e.message); }
  }

  trimBtn.addEventListener('click', doTrim);
  cancelBtn.addEventListener('click', doCancel);

  (async () => {
    try {
      audioUrl = await fileService.playableUrl(track);
      if (!alive) { if (audioUrl && audioUrl.startsWith('blob:')) URL.revokeObjectURL(audioUrl); return; }
      const h = parseInt(readCssVar('--wave-h', '150'), 10) || 150;
      wave = await createWaveform($('[data-wave]', view), audioUrl, {
        start: 0, end: duration || 0, height: h,
        onReady: d => { duration = d || duration; if (!end) end = duration; setRegion(0, duration); },
        onRegion: r => setRegion(r.start, r.end, true),
      });
      if (!alive) { if (wave) wave.destroy(); return; }
      if (!duration) { duration = wave.duration || 0; end = duration; syncLabels(); }
    } catch (e) {
      console.error('[Trimmer] wave init', e);
      if (!alive) return;
      if (e && e.code === 'needRescan') toast(t('player.needRescan'), 'warning');
      $('[data-wave]', view).innerHTML = `<div class="empty-text">${esc(t('trimmer.waveFail'))}</div>`;
    }
  })();

  syncLabels();

  return () => {
    alive = false;
    if (busy) { try { audioService.cancel(); } catch (_) { /* noop */ } }
    stopPreview();
    bar.destroy();
    trimBtn.removeEventListener('click', doTrim);
    cancelBtn.removeEventListener('click', doCancel);
    startEl.removeEventListener('input', onStart);
    endEl.removeEventListener('input', onEnd);
    if (wave) wave.destroy();
    if (audioUrl && audioUrl.startsWith('blob:')) { try { URL.revokeObjectURL(audioUrl); } catch (_) { /* noop */ } }
    if (resultUrl) { try { URL.revokeObjectURL(resultUrl); } catch (_) { /* noop */ } }
    view.remove();
    console.log('[Trimmer] экран закрыт, ресурсы освобождены');
  };
}

export default { mount };