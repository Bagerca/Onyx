// js/views/graph/prefs.js
/* ============================================================
ONYX · ОСТРОВА СВЯЗЕЙ · НАСТРОЙКИ КАРТЫ.
Выделено из graphView.js. Здесь ЕДИНЫЙ владелец:
· дефолтов (потолок узлов зависит от тира устройства);
· персиста в localStorage ('onyx.graph');
· МАППИНГА ползунок 0..1 ↔ физические величины.
Раньше формулы charge/linkDist/gravity/nodeScale/zoom стояли
дважды — в refresh() и в onChange каждого ползунка; расхождение
было вопросом времени. Теперь их знает только этот модуль.
============================================================ */
import perf from '../../utils/perf.js';

const LS_KEY = 'onyx.graph';

export const DEFAULTS = {
  minTracks: 1,
  minLinks: 1,
  maxNodes: perf.isLow() ? 120 : 240,
  charge: 0.45,
  linkDist: 0.42,
  gravity: 0.38,
  zoom: 0.42,
  nodeScale: 0.5,
  sizeBy: 'tracks',
  labels: 'auto',
  palette: 'islands',
  avatars: true,
  glow: true,
  hulls: true,
  bridges: true,
  feats: true,
  albums: false,
  islandFocus: false,
};

export function loadPrefs() {
  try { return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(LS_KEY)) || {}) }; }
  catch (e) { console.warn('[Graph] настройки карты не прочитаны:', e && e.message); return { ...DEFAULTS }; }
}

export function savePrefs(p) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(p)); }
  catch (e) { console.warn('[Graph] настройки карты не сохранены:', e && e.message); }
}

/* --- ползунок (0..1) → значение настройки --- */
export const fromSlider = {
  minTracks: v => 1 + Math.round(v * 9),
  minLinks: v => 1 + Math.round(v * 4),
  zoom: v => 0.22 + v * 2.38,
};

/* --- значение настройки → ползунок (0..1) --- */
export const toSlider = {
  minTracks: n => (n - 1) / 9,
  minLinks: n => (n - 1) / 4,
  zoom: k => (k - 0.22) / 2.38,
};

/* --- физика и вид: ЕДИНАЯ формула для экрана и движка --- */
export const physics = {
  charge: v => 400 + v * 2200,
  linkDist: v => 46 + v * 120,
  gravity: v => 0.008 + v * 0.06,
  nodeScale: v => 0.5 + v * 1.5,
};

/** Параметры движка, выведенные из настроек экрана. */
export function engineParams(p) {
  return {
    charge: physics.charge(p.charge),
    linkDist: physics.linkDist(p.linkDist),
    gravity: physics.gravity(p.gravity),
    nodeScale: physics.nodeScale(p.nodeScale),
    sizeBy: p.sizeBy,
    labels: p.labels,
    paletteMode: p.palette,
    glow: p.glow,
    hulls: p.hulls,
    avatars: p.avatars,
    bridges: p.bridges,
  };
}

export default { DEFAULTS, loadPrefs, savePrefs, fromSlider, toSlider, physics, engineParams };