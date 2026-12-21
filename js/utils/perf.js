// js/utils/perf.js
/* ============================================================
ONYX · Тир устройства и измеримость производительности.
tier: low / mid / high — управляет overscan, fps спектра,
ambient-анимациями, backdrop-filter и частотой тиков.
Режим: auto (по железу) / eco (принудительно low) / max (high).
Атрибут html[data-perf] читают CSS-правила.
Оверлей: fps, long tasks, число DOM-узлов, notify/сек.
Сервис не зависит от store (store зависит от него).
ИЗМЕНЕНО (партия U1): isLow() — единая проверка экономного тира
для JS-драйверов. Четыре копии (player/cover, coverTilt, coverPulse,
spectrum) читали dataset сами; проводка — партия U1b. Источник
правды тот же — dataset (его же читают CSS-правила).
============================================================ */
const LS_MODE = 'onyx.perfMode';
const TIERS = ['low', 'mid', 'high'];
const reduceMQ = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
let mode = 'auto';
try { mode = localStorage.getItem(LS_MODE) || 'auto'; } catch {}
if (!['auto', 'eco', 'max'].includes(mode)) mode = 'auto';
let detected = 'high';
function detect() {
try {
const cores = navigator.hardwareConcurrency || 4;
const mem = navigator.deviceMemory || 4;
let score = 0;
score += cores >= 8 ? 2 : cores >= 6 ? 1 : 0;
score += mem >= 6 ? 2 : mem >= 4 ? 1 : 0;
if (reduceMQ && reduceMQ.matches) score -= 2;
if (window.devicePixelRatio > 2.5) score -= 1;
detected = score >= 3 ? 'high' : score >= 1 ? 'mid' : 'low';
} catch { detected = 'mid'; }
return detected;
}
detect();
function effective() {
if (mode === 'eco') return 'low';
if (mode === 'max') return 'high';
return detected;
}
let tier = effective();
/* --- Счётчики и FPS --- */
let notifies = 0, notifyRate = 0, lastNotifySample = performance.now();
let frames = 0, fps = 0, lastFpsSample = performance.now(), raf = 0;
let longTasks = 0, longObserver = null;
const subs = new Set();
function loop(ts) {
raf = requestAnimationFrame(loop);
frames++;
if (ts - lastFpsSample >= 1000) {
fps = Math.round(frames * 1000 / (ts - lastFpsSample));
frames = 0; lastFpsSample = ts;
notifyRate = Math.round(notifies * 1000 / Math.max(1, ts - lastNotifySample));
notifies = 0; lastNotifySample = ts;
for (const fn of subs) { try { fn(stats()); } catch {} }
}
}
export function startMonitor() {
if (!raf) { frames = 0; lastFpsSample = performance.now(); raf = requestAnimationFrame(loop); }
if (!longObserver && typeof PerformanceObserver !== 'undefined') {
try {
longObserver = new PerformanceObserver(list => { longTasks += list.getEntries().length; });
longObserver.observe({ entryTypes: ['longtask'] });
} catch { longObserver = null; }
}
}
export function stopMonitor() {
if (raf) { cancelAnimationFrame(raf); raf = 0; }
if (longObserver) { try { longObserver.disconnect(); } catch {} longObserver = null; }
}
export function countNotify() { notifies++; }
export function onStats(fn) { subs.add(fn); return () => subs.delete(fn); }
export function stats() {
let nodes = 0;
try { nodes = document.getElementsByTagName('*').length; } catch {}
return { fps, tier, mode, detected, longTasks, nodes, notifyRate };
}
/* --- Возможности по тиру --- */
export function caps() {
const t = tier;
return {
overscan: t === 'low' ? 2 : t === 'mid' ? 3 : 5,
spectrumFrameMs: t === 'low' ? 50 : t === 'mid' ? 33 : 28,
positionTickMs: t === 'low' ? 700 : 500,
ambient: t !== 'low',
backdropFilter: t === 'high',
coversConcurrency: t === 'low' ? 2 : t === 'mid' ? 4 : 6,
scanBatch: t === 'low' ? 24 : 48
};
}
export function getTier() { return tier; }
export function getMode() { return mode; }
export function detectedTier() { return detected; }
/** Экономный тир? Единый источник для JS-драйверов (dataset читают и CSS). */
export const isLow = () => document.documentElement.dataset.perf === 'low';
export function setMode(next) {
mode = ['auto', 'eco', 'max'].includes(next) ? next : 'auto';
try { localStorage.setItem(LS_MODE, mode); } catch {}
tier = effective();
apply();
console.log(`[Perf] режим=${mode}, тир=${tier} (авто=${detected})`);
return tier;
}
export function apply() {
document.documentElement.dataset.perf = tier;
window.dispatchEvent(new CustomEvent('onyx:perf', { detail: { tier, mode } }));
}
export function init() {
apply();
startMonitor();
if (reduceMQ && reduceMQ.addEventListener) {
reduceMQ.addEventListener('change', () => { detect(); tier = effective(); apply(); });
}
document.addEventListener('visibilitychange', () => {
if (document.hidden) stopMonitor(); else startMonitor();
});
console.log(`[Perf] тир=${tier}, режим=${mode}, железо=${detected}`);
}
/* --- Отладочный оверлей (стили из токенов темы) --- */
let overlay = null, overlayUn = null;
export function toggleOverlay(force) {
const want = force != null ? !!force : !overlay;
if (!want) {
if (overlayUn) { overlayUn(); overlayUn = null; }
if (overlay) { overlay.remove(); overlay = null; }
return false;
}
if (overlay) return true;
overlay = document.createElement('div');
overlay.setAttribute('aria-hidden', 'true');
overlay.style.cssText = [
'position:fixed', 'left:8px', 'top:calc(env(safe-area-inset-top,0px) + 8px)',
'z-index:120', 'pointer-events:none', 'padding:6px 9px',
'border-radius:8px', 'font:600 11px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace',
'font-variant-numeric:tabular-nums', 'white-space:pre',
'background:var(--surface-2)', 'color:var(--text-1)',
'border:1px solid var(--accent)', 'box-shadow:var(--shadow-1)', 'opacity:.92'
].join(';');
document.body.appendChild(overlay);
const paint = s => {
if (!overlay) return;
const bad = s.fps > 0 && s.fps < 45;
overlay.style.borderColor = bad ? 'var(--danger)' : 'var(--accent)';
overlay.textContent =
`fps ${String(s.fps).padStart(2)}  tier ${s.tier}\n` +
`long ${s.longTasks}  dom ${s.nodes}\n` +
`notify/s ${s.notifyRate}`;
};
paint(stats());
overlayUn = onStats(paint);
return true;
}
export function overlayVisible() { return !!overlay; }
export default { init, apply, caps, stats, getTier, getMode, setMode, detectedTier, isLow, countNotify, onStats, toggleOverlay, overlayVisible, startMonitor, stopMonitor, TIERS };