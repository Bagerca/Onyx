// js/services/equalizerService.js
/* ============================================================
ONYX · Эквалайзер. Два движка под одним контрактом:
· native — системный Equalizer/BassBoost через OnyxPlayer (APK).
  Пресеты — фиксированные dB-массивы (одинаковы на всех устройствах),
  число полос и частоты сообщает устройство (событие "eq").
· web — цепочка BiquadFilter в графе visualizerService (браузер),
  чтобы dev-режим не деградировал.
Состояние — в Store (slice equalizer), персист — localStorage.
Сервис не знает про UI: только команды и события.
ИЗМЕНЕНО (Этап 2): Добавлена поддержка пользовательских пресетов.
Массив customPresets хранится в localStorage. setPreset умеет
применять как системные, так и кастомные пресеты (по имени).
============================================================ */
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
let customPresets = []; // Массив пользовательских пресетов: { name, bands, bass, preamp }

const OP = () => capPlugin('OnyxPlayer');

function fail(e) {
  console.warn('[EQ]', e && e.message || e);
  const now = Date.now();
  if (now - lastFail > 5000) { lastFail = now; toast(t('eq.fail'), 'error'); }
}

const persist = debounce(() => {
  try {
    const { enabled, preset, bands, bass, preamp } = store.get().equalizer;
    localStorage.setItem(LS_KEY, JSON.stringify({ enabled, preset, bands, bass, preamp, customPresets }));
  } catch (e) { console.warn('[EQ] persist', e); }
}, 300);

function loadSaved() { 
  try { 
    const raw = JSON.parse(localStorage.getItem(LS_KEY)) || {};
    if (!Array.isArray(raw.customPresets)) raw.customPresets = [];
    // Валидация кастомных пресетов
    raw.customPresets = raw.customPresets.filter(p => 
      p && typeof p.name === 'string' && p.name.trim() && !PRESET_KEYS.includes(p.name) && p.name !== 'custom' && Array.isArray(p.bands)
    );
    return raw; 
  } catch { return {}; } 
}

export function bandCount() { return info && info.bands && info.bands.length ? info.bands.length : 5; }
export function bandHz(i) { const b = info && info.bands && info.bands[i]; return b ? b.centerHz : (WEB_FREQS[i] || 0); }
export function getMode() { return mode; }
export function getCustomPresets() { return customPresets.map(p => ({ ...p, bands: p.bands.slice() })); }

/* ---------- native ---------- */
async function nativeApply() {
  const op = OP(); if (!op) return;
  const eq = store.get().equalizer;
  try {
    await op.setEqEnabled({ enabled: eq.enabled });
    await op.setEqLevels({ levels: eq.bands.map(db => Math.round(clamp(db, DB_MIN, DB_MAX) * 100)) });
    await op.setBass({ strength: Math.round(clamp(eq.bass, 0, 1) * 1000) });
    const gainMb = eq.preamp > 0 ? Math.round(eq.preamp * 100) : 0;
    await op.setLoudness({ gain: gainMb });
  } catch (e) { fail(e); }
}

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
  if (!ctx) return;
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
  customPresets = saved.customPresets || [];
  const bands = Array.isArray(saved.bands) && saved.bands.length ? saved.bands.slice(0, 5).map(Number) : [0, 0, 0, 0, 0];
  store.setEqualizer({
    enabled: !!saved.enabled,
    preset: saved.preset || 'flat',
    bands,
    bass: clamp(Number(saved.bass) || 0, 0, 1),
    preamp: clamp(Number(saved.preamp) || 0, 0, 12)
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
  const curPreset = store.get().equalizer.preset;
  const newPreset = customPresets.some(p => p.name === curPreset) ? 'custom' : curPreset;
  store.setEqualizer({ bands, preset: newPreset });
  if (mode === 'native') { const op = OP(); if (op) op.setEqBand({ band: i, level: Math.round(bands[i] * 100) }).catch(fail); }
  else applyWebGains();
  persist();
}

export function setPreset(key) {
  // Системный пресет
  const sysArr = PRESETS[key];
  if (sysArr) {
    store.setEqualizer({ preset: key, bands: sysArr.slice() });
    if (mode === 'native') { const op = OP(); if (op) op.setEqLevels({ levels: sysArr.map(db => Math.round(db * 100)) }).catch(fail); }
    else applyWebGains();
    persist();
    console.log('[EQ] пресет:', key);
    return;
  }
  
  // Кастомный пресет
  const custom = customPresets.find(p => p.name === key);
  if (!custom) return;
  
  const n = bandCount();
  const bands = [];
  for (let i = 0; i < n; i++) {
    bands.push(i < custom.bands.length ? custom.bands[i] : 0);
  }
  store.setEqualizer({ 
    preset: key, 
    bands, 
    bass: clamp(Number(custom.bass) || 0, 0, 1),
    preamp: clamp(Number(custom.preamp) || 0, 0, 12)
  });
  if (mode === 'native') {
    const op = OP();
    if (op) {
      op.setEqLevels({ levels: bands.map(db => Math.round(clamp(db, DB_MIN, DB_MAX) * 100)) }).catch(fail);
      op.setBass({ strength: Math.round(clamp(custom.bass ?? 0, 0, 1) * 1000) }).catch(fail);
      const gainMb = (custom.preamp ?? 0) > 0 ? Math.round((custom.preamp ?? 0) * 100) : 0;
      op.setLoudness({ gain: gainMb }).catch(fail);
    }
  } else {
    applyWebGains();
  }
  persist();
  console.log('[EQ] кастомный пресет:', key);
}

export function setBass(v) {
  const bass = clamp(v, 0, 1);
  const curPreset = store.get().equalizer.preset;
  const newPreset = customPresets.some(p => p.name === curPreset) ? 'custom' : curPreset;
  store.setEqualizer({ bass, preset: newPreset });
  if (mode === 'native') { const op = OP(); if (op) op.setBass({ strength: Math.round(bass * 1000) }).catch(fail); }
  else applyWebGains();
  persist();
}

export function setPreamp(db) {
  const val = Math.round(clamp(db, 0, 12) * 2) / 2;
  const curPreset = store.get().equalizer.preset;
  const newPreset = customPresets.some(p => p.name === curPreset) ? 'custom' : curPreset;
  store.setEqualizer({ preamp: val, preset: newPreset });
  if (mode === 'native') {
    const op = OP();
    if (op) {
      const gainMb = val > 0 ? Math.round(val * 100) : 0;
      op.setLoudness({ gain: gainMb }).catch(fail);
    }
  }
  persist();
}

/* ---------- кастомные пресеты ---------- */
export function saveCustomPreset(name) {
  const clean = String(name || '').trim().slice(0, 32);
  if (!clean || PRESET_KEYS.includes(clean) || clean === 'custom') return false;
  
  const eq = store.get().equalizer;
  const n = bandCount();
  const bands = [];
  for (let i = 0; i < n; i++) bands.push(eq.bands[i] ?? 0);
  
  const rec = { name: clean, bands, bass: eq.bass ?? 0, preamp: eq.preamp ?? 0 };
  const idx = customPresets.findIndex(p => p.name === clean);
  if (idx >= 0) customPresets[idx] = rec; // Перезапись существующего
  else customPresets.push(rec);
  
  store.setEqualizer({ preset: clean, bands: bands.slice() });
  persist();
  console.log('[EQ] пресет сохранён:', clean);
  return true;
}

export function renameCustomPreset(oldName, newName) {
  const clean = String(newName || '').trim().slice(0, 32);
  if (!clean || clean === oldName || PRESET_KEYS.includes(clean) || clean === 'custom') return false;
  if (customPresets.some(p => p.name === clean)) return false;
  
  const idx = customPresets.findIndex(p => p.name === oldName);
  if (idx < 0) return false;
  
  customPresets[idx] = { ...customPresets[idx], name: clean };
  if (store.get().equalizer.preset === oldName) {
    store.setEqualizer({ preset: clean });
  }
  persist();
  console.log('[EQ] пресет переименован:', oldName, '→', clean);
  return true;
}

export function deleteCustomPreset(name) {
  const idx = customPresets.findIndex(p => p.name === name);
  if (idx < 0) return false;
  
  customPresets.splice(idx, 1);
  if (store.get().equalizer.preset === name) {
    store.setEqualizer({ preset: 'custom' });
  }
  persist();
  console.log('[EQ] пресет удалён:', name);
  return true;
}

export default { 
  init, setEnabled, setBand, setPreset, setBass, setPreamp, 
  bandCount, bandHz, getMode, PRESET_KEYS, PRESETS, DB_MIN, DB_MAX,
  getCustomPresets, saveCustomPreset, renameCustomPreset, deleteCustomPreset
};