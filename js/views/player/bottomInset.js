// js/views/player/bottomInset.js
/* ============================================================
ONYX · Нижний инсет экрана «Сейчас играет».
Выделено из views/player/dom.js (партия C · шов 5): замер
таб-бара не имеет отношения ни к стилям, ни к разметке.
Меряем РЕАЛЬНУЮ позицию таб-бара и отдаём корню через
--pv-bottom: плеер заканчивается НАД навигацией, поэтому
библиотеки/коллекции/настройки не перекрываются и кликабельны.
Правила прежние, ДОСЛОВНО:
· пересчёт на resize / роут / смену плотности (rAF, не на событие);
· узел кэшируется и переиспользуется, пока isConnected;
· нет таб-бара → fallback из токена --nav-h (64px);
· ResizeObserver следит за самим таб-баром;
· cleanup снимает слушатели, наблюдатель и незавершённый rAF.
Контракт: bindBottomInset(root) → () => void (обязательно в
cleanup вьюхи).
============================================================ */

export function bindBottomInset(root) {
  const SEL = '.tab-bar, .bottom-nav, .shell > nav, nav.tabbar';
  let nav = null, ro = null, raf = 0;
  const apply = () => {
    raf = 0;
    nav = (nav && nav.isConnected) ? nav : document.querySelector(SEL);
    let px = 0;
    if (nav) {
      const r = nav.getBoundingClientRect();
      px = Math.max(0, window.innerHeight - r.top);
    } else {
      const cs = getComputedStyle(document.documentElement);
      px = (parseFloat(cs.getPropertyValue('--nav-h')) || 64);
    }
    root.style.setProperty('--pv-bottom', px + 'px');
  };
  const schedule = () => { if (!raf) raf = requestAnimationFrame(apply); };
  apply();
  window.addEventListener('resize', schedule);
  window.addEventListener('onyx:route', schedule);
  window.addEventListener('onyx:density', schedule);
  try {
    nav = document.querySelector(SEL);
    if (nav && 'ResizeObserver' in window) { ro = new ResizeObserver(schedule); ro.observe(nav); }
  } catch (e) { console.warn('[PlayerScreen] bottom inset observer', e && e.message); }
  return () => {
    if (raf) cancelAnimationFrame(raf);
    window.removeEventListener('resize', schedule);
    window.removeEventListener('onyx:route', schedule);
    window.removeEventListener('onyx:density', schedule);
    if (ro) ro.disconnect();
  };
}

export default { bindBottomInset };