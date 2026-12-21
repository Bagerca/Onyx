// js/components/spectrum/styles.js
/* ============================================================
ONYX · Стили драйвера пульсирующей точки.
Выделено из components/spectrum.js (рефакторинг, партия D):
файл смешивал инжект CSS, разметку, реестр узлов, покраску и
rAF-драйвер. Здесь ТОЛЬКО версионируемый инжект критикала.
Правила прежние, ДОСЛОВНО:
· идемпотентно: узел с тем же data-v не пересоздаётся;
· смена CSS_VERSION снимает старый узел (hot-reload/dev);
· гашение легаси-анимаций + страховка геометрии контейнера;
· will-change ТОЛЬКО под .is-live — в покое композиторные
  слои не держим (это и есть главный перф-инвариант точки).
Кожа (цвета, градиенты, размеры слоёв) живёт в css/components/
list.css — здесь только структура и гейт композитора.
============================================================ */

export const CSS_ID = 'onyx-spectrum-css';
const CSS_VERSION = '4';

export function ensureStyles() {
  const existing = document.getElementById(CSS_ID);
  if (existing && existing.dataset.v === CSS_VERSION) return;
  if (existing) existing.remove();
  const el = document.createElement('style');
  el.id = CSS_ID;
  el.dataset.v = CSS_VERSION;
  /* Гашение легаси-анимаций + страховка геометрии. Кожа — в list.css.
     will-change только под .is-live: в покое слои не держим. */
  el.textContent = [
    '[data-onyx-eq] > *{animation:none!important;transition:none!important;}',
    '[data-onyx-eq].is-live > *{will-change:transform,opacity;}',
    '[data-onyx-eq]{position:relative;display:grid;place-items:center;',
    'width:var(--pulse-dot,30px);height:var(--pulse-dot,30px);flex:none;overflow:visible;}',
    '[data-onyx-eq] > i{position:absolute;border-radius:50%;pointer-events:none;}',
  ].join('');
  document.head.appendChild(el);
}

export default { ensureStyles, CSS_ID };