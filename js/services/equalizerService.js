/* ============================================================
ONYX · Эквалайзер. Два движка под одним контрактом:
· native — системный Equalizer/BassBoost через OnyxPlayer (APK).
  Пресеты — фиксированные dB-массивы (одинаковы на всех устройствах),
  число полос и частоты сообщает устройство (событие "eq").
· web — цепочка BiquadFilter в графе visualizerService (браузер),
  чтобы dev-режим не деградировал.
Состояние — в Store (slice equalizer), персист — localStorage.
Сервис не знает про UI: только команды и события.
============================================================ */
// TODO: Future Enhancement — 10 полос через DynamicsProcessing (API 28+)
// TODO: Future Enhancement — пользовательские пресеты (сохранение своих кривых)
// TODO: Future Enhancement — LoudnessEnhancer как системная нормализация
import store from '../store.js';
import visualizer from './visualizerService.js';
import { capPlugin, isNative, clamp, debounce } from '../utils/helpers.js';
import { toast } from '../components/modal.js';
import { t } from '../utils/strings.js';

const LS_KEY = 'onyx.equalizer';
export const DB_MIN = -12, DB_MAX = 12;
export const WEB_FREQS = [60, 230, 910, 3600, 14000];
export const PRESETS = {
  flat: [0, 0, 0, 0, 0],
  bass: [6, 4, 1, 0, 0],
  vocal: [-2, 0, 3, 3, 1],
  rock: [4, 2, -1, 2, 4],
  pop: [1, 3, 3, 1, -1],
  electronic: [5, 3, 0, 2, 4],
  classical: [0, 0, 0, 2, 3]
};
export const PRESET_KEYS = Object.keys(PRESETS);

let booted = false, mode = 'off', info = null;
let webCtx = null, filters = null, bassNode = null;
let lastFail = 0;

const OP = () => capPlugin('OnyxPlayer');

function fail(e) {
  console.warn('[EQ]', e && e.message || e);
  const now = Date.now();
  if (now - lastFail > 5000) { lastFail = now; toast(t('eq.fail'), 'error'); }
}

const persist = debounce(() => {
  try {
    const { enabled, preset, bands, bass } = store.get().equalizer;
    localStorage.setItem(LS_KEY, JSON.stringify({ enabled, preset, bands, bass }));
  } catch (e) { console.warn('[EQ] persist', e); }
}, 300);

function loadSaved() { try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch { return {}; } }

export function bandCount() { return info && info.bands && info.bands.length ? info.bands.length : 5; }
export function bandHz(i) { const b = info && info.bands && info.bands[i]; return b ? b.centerHz : (WEB_FREQS[i] || 0); }
export function getMode() { return mode; }

/* ---------- native ---------- */
async function nativeApply() {
  const op = OP(); if (!op) return;
  const eq = store.get().equalizer;
  try {
    await op.setEqEnabled({ enabled: eq.enabled });
    await op.setEqLevels({ levels: eq.bands.map(db => Math.round(clamp(db, DB_MIN, DB_MAX) * 100)) });
    await op.setBass({ strength: Math.round(clamp(eq.bass, 0, 1) * 1000) });
  } catch (e) { fail(e); }
}

/* Эхо "eq" приходит при перечеплении эффектов (смена audio-session):
   уровни — из устройства, enabled НЕ берём (Store — источник правды). */
function onNativeInfo(e) {
  if (!e) return;
  info = e;
  const patch = { info: e };
  if (Array.isArray(e.levels) && e.levels.length) patch.bands = e.levels.map(mb => mb / 100);
  store.setEqualizer(patch);
}

/* ---------- web ---------- */
function applyWebGains() {
  if (!filters || !webCtx) return;
  const eq = store.get().equalizer;
  const now = webCtx.currentTime;
  try {
    filters.forEach((f, i) => f.gain.setTargetAtTime(eq.enabled ? clamp(eq.bands[i] || 0, DB_MIN, DB_MAX) : 0, now, 0.02));
    if (bassNode) bassNode.gain.setTargetAtTime(eq.enabled ? clamp(eq.bass, 0, 1) * 10 : 0, now, 0.02);
  } catch (e) { console.warn('[EQ] web gains', e); }
}

function buildWebChain() {
  const ctx = visualizer.context();
  if (!ctx) return; // граф появится при первом воспроизведении — событие позовёт снова
  if (webCtx === ctx && filters) { applyWebGains(); return; }
  webCtx = ctx;
  try {
    bassNode = ctx.createBiquadFilter();
    bassNode.type = 'lowshelf'; bassNode.frequency.value = 105; bassNode.Q.value = 0.7;
    filters = WEB_FREQS.map(f => {
      const n = ctx.createBiquadFilter();
      n.type = 'peaking'; n.frequency.value = f; n.Q.value = 1.1;
      return n;
    });
    let prev = bassNode;
    filters.forEach(f => { prev.connect(f); prev = f; });
    visualizer.setEqChain(bassNode, filters[filters.length - 1]);
    applyWebGains();
    console.log('[EQ] web-цепь BiquadFilter подключена');
  } catch (e) { fail(e); }
}

/* ---------- init ---------- */
export async function init() {
  if (booted) return;
  booted = true;
  const saved = loadSaved();
  const bands = Array.isArray(saved.bands) && saved.bands.length ? saved.bands.slice(0, 5).map(Number) : [0, 0, 0, 0, 0];
  store.setEqualizer({
    enabled: !!saved.enabled,
    preset: saved.preset || 'flat',
    bands,
    bass: clamp(Number(saved.bass) || 0, 0, 1)
  });
  if (isNative() && OP()) {
    mode = 'native';
    const op = OP();
    try { op.addListener('eq', e => onNativeInfo(e)); } catch (e) { console.warn('[EQ] listener', e); }
    try { onNativeInfo(await op.getEq()); } catch (e) { console.warn('[EQ] getEq', e && e.message); }
    await nativeApply();
    console.log('[EQ] режим: native DSP (системный Equalizer)');
  } else if (window.AudioContext || window.webkitAudioContext) {
    mode = 'web';
    window.addEventListener('onyx:audiograph', buildWebChain);
    buildWebChain();
    console.log('[EQ] режим: Web Audio (браузер)');
  } else {
    mode = 'off';
    console.warn('[EQ] DSP недоступен в этой среде');
  }
  store.setEqualizer({ mode, info });
}

/* ---------- команды ---------- */
export function setEnabled(v) {
  store.setEqualizer({ enabled: !!v });
  if (mode === 'native') { const op = OP(); if (op) op.setEqEnabled({ enabled: !!v }).catch(fail); }
  else applyWebGains();
  persist();
}

export function setBand(i, db) {
  const bands = store.get().equalizer.bands.slice();
  bands[i] = Math.round(clamp(db, DB_MIN, DB_MAX) * 2) / 2;
  store.setEqualizer({ bands, preset: 'custom' });
  if (mode === 'native') { const op = OP(); if (op) op.setEqBand({ band: i, level: Math.round(bands[i] * 100) }).catch(fail); }
  else applyWebGains();
  persist();
}

export function setPreset(key) {
  const arr = PRESETS[key];
  if (!arr) return;
  store.setEqualizer({ preset: key, bands: arr.slice() });
  if (mode === 'native') { const op = OP(); if (op) op.setEqLevels({ levels: arr.map(db => Math.round(db * 100)) }).catch(fail); }
  else applyWebGains();
  persist();
  console.log('[EQ] пресет:', key);
}

export function setBass(v) {
  const bass = clamp(v, 0, 1);
  store.setEqualizer({ bass });
  if (mode === 'native') { const op = OP(); if (op) op.setBass({ strength: Math.round(bass * 1000) }).catch(fail); }
  else applyWebGains();
  persist();
}

export default { init, setEnabled, setBand, setPreset, setBass, bandCount, bandHz, getMode, PRESET_KEYS, PRESETS, DB_MIN, DB_MAX };