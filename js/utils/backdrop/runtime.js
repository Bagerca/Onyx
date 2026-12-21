// js/utils/backdrop/runtime.js
/* ============================================================
ONYX · Glass-runtime: критические структурные правила + флаг
экрана. Выделено из utils/backdrop.js.
ДИАГНОЗ, который это лечит: полоса справа принадлежала КОРНЮ
документа (<html>), а не плееру. Дефолтная margin body добавляла
~16px к ширине fixed-оболочки → документ переполнялся →
классический скроллбар резервировал место справа.
Здесь:
· инжект критикала (дублирует структурную часть player-glass.css
  намеренно — работает, даже если файл стилей не доехал);
· подключение css/player-glass.css;
· флаг data-onyx-screen="player" на <html> (старые WebView без
  :has()), два кадра: монтирование вью → после лэйаута;
· проверка покрытия: слой фона обязан доходить до правого края,
  а видимая картинка — закрывать сам слой.
Цветов нет — только структура. Поведение перенесено 1:1.
============================================================ */

/* Критический минимум: корень документа + скроллбары экрана плеера. */
const CRITICAL_CSS = [
  'html{margin:0;padding:0;overflow-x:hidden;scrollbar-width:none;-ms-overflow-style:none;scrollbar-gutter:auto;background:var(--bg)}',
  'html::-webkit-scrollbar{width:0!important;height:0!important;display:none!important;background:transparent!important}',
  'body{margin:0;padding:0;scrollbar-width:none;-ms-overflow-style:none;scrollbar-gutter:auto;background:var(--bg)}',
  'body::-webkit-scrollbar{width:0!important;height:0!important;display:none!important;background:transparent!important}',
  '#app,.app,.app-shell,.shell,#root{max-width:100%;box-sizing:border-box}',
  '[data-onyx-screen="player"],[data-onyx-screen="player"] body,[data-onyx-screen="player"] *{scrollbar-width:none!important;-ms-overflow-style:none!important;scrollbar-gutter:auto!important}',
  '[data-onyx-screen="player"]::-webkit-scrollbar,[data-onyx-screen="player"] body::-webkit-scrollbar,[data-onyx-screen="player"] *::-webkit-scrollbar{width:0!important;height:0!important;display:none!important;background:transparent!important}'
].join('\n');

let runtimeReady = false;

function isPlayerScreen() {
  if (document.querySelector('.player-view')) return true;
  const h = location.hash || '';
  return /^#\/(track|player)(\/|\?|$)/.test(h);
}

function syncScreenFlag() {
  const root = document.documentElement;
  const on = isPlayerScreen();
  const cur = root.getAttribute('data-onyx-screen');
  if (on && cur !== 'player') {
    root.setAttribute('data-onyx-screen', 'player');
    verifyCoverage();
  } else if (!on && cur === 'player') {
    root.removeAttribute('data-onyx-screen');
  }
}

/* Два кадра: первый — монтирование вью, второй — после лэйаута. */
function scheduleSync() {
  requestAnimationFrame(() => {
    syncScreenFlag();
    requestAnimationFrame(syncScreenFlag);
  });
}

/* Покрытие: слой фона доходит до правого края вьюпорта,
   а видимая картинка закрывает сам слой (иначе кромка видна). */
function verifyCoverage() {
  requestAnimationFrame(() => {
    try {
      const bd = document.querySelector('.pv-bg');
      if (!bd) return;
      const vw = document.documentElement.clientWidth;
      const r = bd.getBoundingClientRect();
      const gap = vw - Math.round(r.right);
      if (gap > 2) {
        console.warn('[Backdrop] фон не доходит до правого края на ' + gap +
          'px — запусти window.__ONYX_GLASS__.diagnose()');
        return;
      }
      const img = bd.querySelector('img.is-visible');
      if (img) {
        const ir = img.getBoundingClientRect();
        const uncovered = Math.max(Math.round(ir.left - r.left), Math.round(r.right - ir.right));
        if (uncovered > 2) {
          console.warn('[Backdrop] картинка фона не покрывает слой на ' + uncovered +
            'px (max-width/transform?) — window.__ONYX_GLASS__.diagnose()');
          return;
        }
      }
      console.log('[Backdrop] фон перекрывает вьюпорт полностью, полосы нет');
    } catch (e) {
      console.warn('[Backdrop] проверка покрытия:', e && e.message);
    }
  });
}

/** Инжект критических правил, подключение glass-слоя, слушатели роутера. */
export function ensureGlassStyles() {
  if (runtimeReady) return;
  runtimeReady = true;
  try {
    if (!document.getElementById('onyx-glass-critical')) {
      const style = document.createElement('style');
      style.id = 'onyx-glass-critical';
      style.textContent = CRITICAL_CSS;
      document.head.appendChild(style);
    }
    if (!document.getElementById('onyx-player-glass')) {
      const link = document.createElement('link');
      link.id = 'onyx-player-glass';
      link.rel = 'stylesheet';
      link.href = 'css/player-glass.css';
      link.onerror = () => console.warn('[Backdrop] css/player-glass.css не загружен — работает инлайн-критикал');
      document.head.appendChild(link);
    }
    window.addEventListener('onyx:route', scheduleSync);
    window.addEventListener('hashchange', scheduleSync);
    window.addEventListener('resize', scheduleSync);
    scheduleSync();
    console.log('[Backdrop] glass-runtime запущен (критикал + флаг экрана)');
  } catch (e) {
    runtimeReady = false;
    console.warn('[Backdrop] не удалось запустить glass-runtime:', e && e.message);
  }
}

export default { ensureGlassStyles };