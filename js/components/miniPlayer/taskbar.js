// js/components/miniPlayer/taskbar.js
/* ============================================================
ONYX · Замер липкой панели действий экрана (--taskbar-h).
Выделено из components/miniPlayer.js. Это универсальная механика,
не привязанная к хотбару: любой экран помечает свою нижнюю панель
атрибутом data-taskbar («Сохранить» в редакторе), а модуль держит
её реальную высоту в CSS-переменной.
Порядок снизу вверх: таб-бар → панель действий → хотбар → контент
(css/components/shell.css поднимает .miniplayer на --taskbar-h,
overlay.css — тосты).
Гарантии прежние:
· замер НЕ на каждое уведомление Store: в стабильном состоянии
  только дешёвая проверка isConnected, без forced layout;
· высоту ведёт ResizeObserver (панель растёт, когда появляется
  строка стадии/прогресс);
· publish пишет переменную только при смене целого пикселя;
· destroy снимает наблюдатель и переменную.
ИЗМЕНЕНО (ФИКС «ResizeObserver loop completed with undelivered
notifications»): колбэк наблюдателя больше НЕ читает offsetHeight
и не пишет CSS-переменную синхронно. Запись --taskbar-h меняет
позицию хотбара и тостов, из-за чего в том же кадре рождались
новые наблюдения и браузер сообщал о незавершённом цикле.
Теперь колбэк взводит rAF (measure в следующем кадре), а
синхронный путь остался только у sync() — он зовётся из
покраски хотбара, которая и так идёт в кадре уведомления Store.
Контракт прежний: sync(), measure(), destroy().
============================================================ */
const TASKBAR_SEL = '[data-taskbar]';

export function createTaskbarMonitor() {
let alive = true;
let el = null;
let ro = null;
let raf = 0;
let lastH = -1;

function publish(h) {
const v = Math.max(0, Math.round(Number(h) || 0));
if (v === lastH) return;
lastH = v;
document.documentElement.style.setProperty('--taskbar-h', v + 'px');
}

/** Один замер текущей панели (синхронный путь для sync()). */
function measure() {
if (!alive) return;
publish(el ? (el.offsetHeight || 0) : 0);
}

/** Замер в следующем кадре — путь наблюдателя (без записи в колбэке). */
function schedule() {
if (!alive || raf) return;
raf = requestAnimationFrame(() => { raf = 0; measure(); });
}

function dropObserver() {
if (ro) { try { ro.disconnect(); } catch (_) { /* noop */ } ro = null; }
}

/** Найти панель текущего экрана; в стабильном состоянии — no-op. */
function sync() {
if (!alive) return;
if (el && el.isConnected) return;
dropObserver();
el = document.querySelector(TASKBAR_SEL);
if (el) {
try {
if ('ResizeObserver' in window) {
ro = new ResizeObserver(schedule);
ro.observe(el);
}
} catch (e) { console.warn('[MiniTaskbar] observer:', e && e.message); }
console.log('[MiniTaskbar] липкая панель экрана найдена — контент поднят над ней');
}
measure();
}

return {
sync,
measure,
destroy() {
alive = false;
if (raf) { cancelAnimationFrame(raf); raf = 0; }
dropObserver();
el = null;
lastH = -1;
document.documentElement.style.removeProperty('--taskbar-h');
},
};
}

export default { createTaskbarMonitor };