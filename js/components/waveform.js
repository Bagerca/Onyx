/* ============================================================
   ONYX · Waveform: wavesurfer.js + regions (drag handles).
   Fallback: canvas-пики через Web Audio, если библиотека недоступна.
   ============================================================ */
import { loadModule, readCssVar } from '../utils/loader.js';
import { clamp } from '../utils/helpers.js';

const WS_URLS = ['js/vendor/wavesurfer.esm.js', 'https://cdn.jsdelivr.net/npm/wavesurfer.js@7/dist/wavesurfer.esm.js'];
const RG_URLS = ['js/vendor/plugins/regions.esm.js', 'https://cdn.jsdelivr.net/npm/wavesurfer.js@7/dist/plugins/regions.esm.js'];

export async function createWaveform(container, url, { start = 0, end = 0, height = 150, onReady = () => {}, onRegion = () => {} } = {}) {
  const accent = readCssVar('--accent', '#39FF14');
  const wave = readCssVar('--text-3', '#63636B');
  const soft = readCssVar('--accent-soft', 'rgba(57,255,20,0.12)');
  try {
    const WaveSurfer = (await loadModule(WS_URLS)).default;
    const Regions = (await loadModule(RG_URLS)).default;
    const regions = Regions.create();
    const ws = WaveSurfer.create({
      container, url, height, waveColor: wave, progressColor: accent, cursorColor: accent,
      barWidth: 2, barGap: 1, barRadius: 2, plugins: [regions]
    });
    let region = null, duration = 0;
    ws.on('ready', () => {
      duration = ws.getDuration();
      const e = end > 0 ? Math.min(end, duration) : duration;
      region = regions.addRegion({ start: clamp(start, 0, duration), end: e, color: soft, drag: true, resize: true });
      onReady(duration);
      onRegion({ start: region.start, end: region.end });
    });
    const emit = () => { if (region) onRegion({ start: region.start, end: region.end }); };
    try { regions.on('region-updated', emit); } catch {}
    ws.on('interaction', emit);
    ws.on('error', e => console.warn('[Waveform] ws error', e));
    return {
      engine: 'wavesurfer',
      get duration() { return duration; },
      setRegion(s, e) { if (region) region.setOptions({ start: clamp(s, 0, duration), end: clamp(e, 0, duration) }); },
      destroy() { try { ws.destroy(); } catch {} }
    };
  } catch (e) {
    console.warn('[Waveform] wavesurfer недоступен, canvas fallback', e);
    return canvasFallback(container, url, { start, end, height, onReady, onRegion, accent, wave, soft });
  }
}
async function canvasFallback(container, url, { start, end, height, onReady, onRegion, accent, wave, soft }) {
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%'; canvas.style.height = height + 'px'; canvas.style.display = 'block';
  container.innerHTML = ''; container.appendChild(canvas);
  let duration = 0, peaks = [], region = { start, end };
  function draw() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = container.clientWidth || 300;
    canvas.width = w * dpr; canvas.height = height * dpr;
    const x = canvas.getContext('2d'); x.scale(dpr, dpr);
    x.clearRect(0, 0, w, height);
    const n = peaks.length || 1, bw = w / n;
    x.fillStyle = wave;
    for (let i = 0; i < n; i++) { const h = Math.max(2, peaks[i] * height * 0.9); x.fillRect(i * bw, (height - h) / 2, Math.max(1, bw - 1), h); }
    if (duration > 0) {
      const sx = region.start / duration * w, ex = region.end / duration * w;
      x.fillStyle = soft; x.fillRect(sx, 0, ex - sx, height);
      x.fillStyle = accent; x.fillRect(sx, 0, 3, height); x.fillRect(ex - 3, 0, 3, height);
    }
  }
  try {
    const res = await fetch(url); const ab = await res.arrayBuffer();
    const AC = window.AudioContext || window.webkitAudioContext; const ctx = new AC();
    const buf = await ctx.decodeAudioData(ab); try { await ctx.close(); } catch {}
    duration = buf.duration;
    const data = buf.getChannelData(0), N = 240, step = Math.floor(data.length / N) || 1;
    for (let i = 0; i < N; i++) { let m = 0; for (let j = 0; j < step; j += 16) m = Math.max(m, Math.abs(data[i * step + j] || 0)); peaks.push(m); }
    region = { start: clamp(start, 0, duration), end: end > 0 ? clamp(end, 0, duration) : duration };
    onReady(duration); onRegion(region); draw();
  } catch (e) { console.warn('[Waveform] fallback decode не удался', e); onReady(0); }
  const ro = new ResizeObserver(draw); ro.observe(container);
  return {
    engine: 'canvas',
    get duration() { return duration; },
    setRegion(s, e) { region = { start: clamp(s, 0, duration || e), end: clamp(e, 0, duration || e) }; draw(); },
    destroy() { ro.disconnect(); container.innerHTML = ''; }
  };
}