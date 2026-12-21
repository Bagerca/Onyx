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
Контракт: createTaskbarMonitor() → { sync(), measure(), destroy() }.
============================================================ */
const TASKBAR_SEL = '[data-taskbar]';

export function createTaskbarMonitor() {
  let alive = true;
  let el = null;
  let ro = null;
  let lastH = -1;

  function publish(h) {
    const v = Math.max(0, Math.round(Number(h) || 0));
    if (v === lastH) return;
    lastH = v;
    document.documentElement.style.setProperty('--taskbar-h', v + 'px');
  }

  /** Один замер текущей панели (зовёт и ResizeObserver). */
  function measure() {
    if (!alive) return;
    publish(el ? (el.offsetHeight || 0) : 0);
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
          ro = new ResizeObserver(measure);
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
      dropObserver();
      el = null;
      lastH = -1;
      document.documentElement.style.removeProperty('--taskbar-h');
    },
  };
}

export default { createTaskbarMonitor };