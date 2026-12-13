/* ============================================================
ONYX · Триммер: waveform + region handles, превью фрагмента,
обрезка FFmpeg с прогрессом/отменой, экспорт.
ОПТИМИЗАЦИЯ: ядро FFmpeg грузится только по кнопке «Обрезать»,
байты файла освобождаются сразу после обработки, превью-Audio
корректно освобождается, высота волны берётся из токена темы.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import fileService from '../services/fileService.js';
import audioService from '../services/audioService.js';
import { createWaveform } from '../components/waveform.js';
import { icon } from '../utils/icons.js';
import { $, esc, fmtTime, clamp } from '../utils/helpers.js';
import { sanitizeFileName, readCssVar } from '../utils/loader.js';
import { t } from '../utils/strings.js';
import { toast } from '../components/modal.js';

function resolveTrack(ctx) {
  const id = ctx.params.id;
  if (id && store.findTrack(id)) return store.findTrack(id);
  const file = ctx.query.file;
  if (file) return store.get().library.tracks.find(tr => tr.name === file || tr.path === file) || null;
  return null;
}

export function mount(outlet, ctx) {
  const track = resolveTrack(ctx);
  const view = document.createElement('section');
  view.className = 'view';

  if (!track) {
    view.innerHTML = `<div class="empty"><div class="empty-art">${icon('alert')}</div><div class="empty-title">${esc(t('trimmer.notFound'))}</div><div class="empty-actions"><button class="btn btn-primary" data-back>${esc(t('error.home'))}</button></div></div>`;
    outlet.appendChild(view); $('[data-back]', view).addEventListener('click', () => router.navigate('/library'));
    return () => {};
  }

  let wave = null, audioUrl = null, duration = track.duration || 0, start = 0, end = duration || 0;
  let preview = null, previewTimer = null, resultUrl = null, busy = false, alive = true;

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
<button class="btn btn-s" data-preview>${icon('play')}${esc(t('trimmer.preview'))}</button>
<button class="btn btn-s btn-ghost" data-stop>${icon('pause')}${esc(t('common.pause'))}</button>
<span class="muted mono" data-region-len></span>
</div>
</div>
<div class="card">
<div class="card-title">${esc(t('trimmer.export'))}</div>
<div class="editor-fields">
<label class="field"><span class="field-label">${esc(t('editor.fileName'))}</span><input class="input" data-name value="${esc(sanitizeFileName(track.title + ' (trim).' + track.ext))}"></label>
<label class="field"><span class="field-label">${esc(t('trimmer.format'))}</span>
<select class="select" data-format><option value="source">${esc(t('trimmer.formatSource'))}</option><option value="mp3">MP3</option><option value="wav">WAV</option></select></label>
</div>
<div class="editor-progress hidden" data-progress>
<div class="scan-banner-top"><span class="loader-squares"><i></i><i></i><i></i></span><span data-progress-label>${esc(t('trimmer.processing'))}</span><span class="num" data-progress-num>0%</span></div>
<div class="scan-bar"><i data-progress-bar></i></div>
</div>
<div class="editor-actions">
<button class="btn btn-primary" data-trim>${icon('scissors')}${esc(t('trimmer.trim'))}</button>
<button class="btn btn-ghost hidden" data-cancel-trim>${esc(t('common.cancel'))}</button>
</div>
</div>
<div class="card hidden" data-result>
<div class="card-title">${esc(t('trimmer.result'))}</div>
<audio controls data-result-audio style="width:100%"></audio>
<div class="editor-actions"><button class="btn btn-primary" data-download>${icon('download')}${esc(t('trimmer.download'))}</button></div>
</div>
</div>`;
  outlet.appendChild(view);

  const startEl = $('[data-start]', view), endEl = $('[data-end]', view);
  const progressEl = $('[data-progress]', view), progressBar = $('[data-progress-bar]', view), progressNum = $('[data-progress-num]', view), progressLabel = $('[data-progress-label]', view);

  function paintRange(el, pct) { el.style.setProperty('--p', clamp(pct, 0, 100) + '%'); }

  function syncLabels() {
    $('[data-start-label]', view).textContent = fmtTime(start);
    $('[data-end-label]', view).textContent = fmtTime(end);
    $('[data-region-len]', view).textContent = fmtTime(Math.max(0, end - start));
    $('[data-len]', view).textContent = fmtTime(duration);
    if (duration > 0) {
      startEl.value = start / duration * 100;
      endEl.value = end / duration * 100;
      paintRange(startEl, startEl.value);
      paintRange(endEl, endEl.value);
    }
  }

  function setRegion(s, e, fromWave = false) {
    if (!duration) return;
    start = clamp(s, 0, duration); end = clamp(e, start, duration);
    if (end - start < 0.05) end = Math.min(duration, start + 0.05);
    syncLabels();
    if (!fromWave && wave) wave.setRegion(start, end);
  }

  startEl.addEventListener('input', () => setRegion(duration * startEl.value / 100, end));
  endEl.addEventListener('input', () => setRegion(start, duration * endEl.value / 100));
  $('[data-back]', view).addEventListener('click', () => router.navigate('/track/' + track.id));

  function stopPreview() {
    if (previewTimer) { clearInterval(previewTimer); previewTimer = null; }
    if (preview) {
      try { preview.pause(); preview.removeAttribute('src'); preview.load(); } catch {}
      preview = null;
    }
  }

  $('[data-preview]', view).addEventListener('click', async () => {
    stopPreview();
    if (!audioUrl) return;
    preview = new Audio(audioUrl);
    preview.preload = 'auto';
    try { preview.currentTime = start; await preview.play(); }
    catch { toast(t('player.loadError'), 'error'); stopPreview(); return; }
    previewTimer = setInterval(() => {
      if (preview && preview.currentTime >= end) { preview.pause(); preview.currentTime = start; }
    }, 80);
  });
  $('[data-stop]', view).addEventListener('click', stopPreview);

  function setProgress(p) {
    if (!alive) return;
    progressEl.classList.remove('hidden');
    const pct = Math.round(clamp(p, 0, 1) * 100);
    progressBar.style.width = pct + '%';
    progressNum.textContent = pct + '%';
  }

  $('[data-trim]', view).addEventListener('click', async () => {
    if (busy) return;
    if (end - start < 0.05) { toast(t('trimmer.tooShort'), 'warning'); return; }
    busy = true;
    $('[data-trim]', view).disabled = true;
    $('[data-cancel-trim]', view).classList.remove('hidden');
    let bytes = null;
    try {
      progressLabel.textContent = t('common.loading');
      setProgress(0);
      bytes = await fileService.readBytes(track);
      if (!bytes) { const e = new Error('needRescan'); e.code = 'needRescan'; throw e; }

      if (!audioService.isReady()) progressLabel.textContent = t('editor.engineLoading');
      else progressLabel.textContent = t('trimmer.processing');

      const format = $('[data-format]', view).value;
      const result = await audioService.trim({ bytes, ext: track.ext, start, end, format, onProgress: p => setProgress(p) });
      bytes = null; // освобождаем исходный буфер сразу

      const blob = audioService.blobFrom(result.bytes, result.ext);
      if (resultUrl) URL.revokeObjectURL(resultUrl);
      resultUrl = URL.createObjectURL(blob);
      const name = sanitizeFileName($('[data-name]', view).value.replace(/\.[^.]+$/, '') + '.' + result.ext);
      $('[data-name]', view).value = name;
      $('[data-result]', view).classList.remove('hidden');
      $('[data-result-audio]', view).src = resultUrl;
      $('[data-download]', view).onclick = () => fileService.exportBlob(name, blob);
      progressLabel.textContent = t('trimmer.processing');
      setProgress(1);
      toast(result.fallback ? t('trimmer.fallbackWav') : t('trimmer.done'), 'success');
    } catch (e) {
      console.error('[Trimmer]', e);
      if (String(e && e.message).includes('cancelled')) toast(t('trimmer.cancelled'), 'info');
      else if (e && e.code === 'needRescan') toast(t('player.needRescan'), 'warning');
      else if (e && e.code === 'tooLarge') toast(t('toast.tooLarge'), 'error');
      else toast(t('trimmer.fail'), 'error');
    } finally {
      bytes = null;
      busy = false;
      if (alive) {
        $('[data-trim]', view).disabled = false;
        $('[data-cancel-trim]', view).classList.add('hidden');
      }
    }
  });

  $('[data-cancel-trim]', view).addEventListener('click', () => audioService.cancel());

  (async () => {
    try {
      audioUrl = await fileService.playableUrl(track);
      if (!alive) return;
      const h = parseInt(readCssVar('--wave-h', '150'), 10) || 150;
      wave = await createWaveform($('[data-wave]', view), audioUrl, {
        start: 0, end: duration || 0, height: h,
        onReady: d => { duration = d || duration; if (!end) end = duration; setRegion(0, duration); },
        onRegion: r => setRegion(r.start, r.end, true)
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

  return () => {
    alive = false;
    stopPreview();
    if (wave) wave.destroy();
    if (audioUrl && audioUrl.startsWith('blob:')) URL.revokeObjectURL(audioUrl);
    if (resultUrl) URL.revokeObjectURL(resultUrl);
  };
}