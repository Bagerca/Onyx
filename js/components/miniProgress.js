// js/components/miniProgress.js
/* ============================================================
ONYX · Полоса хотбара (мини-плеера).
Позицию даёт PlaybackClock (общие часы приложения) — скорость
полосы ровная 1×, без рывков на тиках натива. Пишем transform с
!important, чтобы перекрывать любые width/transform-записи
оболочки в любом порядке кадров. Только композитор, ноль layout.

НОВОЕ: МЯГКИЙ КОНЕЦ ПОЛОСЫ.
Раньше головка (.mini-smooth-head) создавалась ТОЛЬКО в ветке
собственной полосы; в живом приложении полоса — легаси-узел
[data-mini-progress] из miniPlayerHtml, он «усыновлялся», и
головки не было вовсе: полоса обрывалась вертикальной гранью,
а её box-shadow плющился вместе со scaleX.
Теперь головка .mini-progress-head создаётся ВСЕГДА и в обеих
ветках, отдельным узлом внутри .miniplayer:
· едет translateX (не scaleX) → свечение не искажается;
· разметка и вид — в css/components/shell.css (mph-trail/spill/
  glow/dot), здесь только позиция и гейты;
· --mph-in гасит головку на нуле и на финише (плавно), поэтому
  на старте трека нет одинокого огонька у левой кромки;
· .is-paused приглушает жар — пауза читается и на полосе;
· прозрачность уважает свайп хотбара так же, как сама полоса.
Левый хвост на малой позиции обрезается overflow:hidden самого
.miniplayer — по пустой дорожке свечение не рисуется.
============================================================ */
import store from '../store.js';
import { clamp } from '../utils/helpers.js';
import * as clock from '../utils/playbackClock.js';

const MINI_SEL = '.miniplayer, [data-miniplayer], .mini-player';
const FILL_SEL = [
  '[data-mini-progress] > i', '[data-mini-progress] > span', '[data-mini-progress] > div',
  '[data-mini-bar] > i', '[data-mini-bar] > span',
  '.mini-progress > i', '.miniplayer-progress > i', '.mini-fill', '[data-mini-fill]',
  '[data-mini-progress]', '[data-mini-bar]', '.mini-progress', '.miniplayer-progress'
].join(', ');

const HEAD_HTML = '<i class="mph-trail"></i><i class="mph-spill"></i><i class="mph-glow"></i><i class="mph-dot"></i>';
const GATE_STEP = 50;      // квантование гейта: 50 шагов, без записи на каждый кадр

const CSS_ID = 'onyx-mini-smooth-css';
const CSS = [
  '.mini-smooth{position:absolute;left:0;right:0;top:0;height:3px;overflow:hidden;pointer-events:none;z-index:2;border-radius:var(--radius-l) var(--radius-l) 0 0}',
  '.mini-smooth > i{position:absolute;inset:0;background:linear-gradient(90deg,var(--accent-soft),var(--accent));transform-origin:left center;transform:scaleX(0);will-change:transform}',
  '.mini-smooth-adopt{width:100%!important;max-width:none!important;transform-origin:left center!important;transition:none!important;will-change:transform}',
  '.mini-smooth-adopt *{width:100%!important;max-width:none!important;transform:none!important;transition:none!important}'
].join('');

let alive = false, mo = null, unFrame = null;
let mini = null, fill = null, head = null, injected = null, adopted = null;
let lastIn = -1, lastPaused = null;

const P = () => store.get().player || {};

function ensureCss() {
  if (document.getElementById(CSS_ID)) return;
  const st = document.createElement('style');
  st.id = CSS_ID;
  st.textContent = CSS;
  document.head.appendChild(st);
}

function isMiniHidden() {
  return !mini || mini.classList.contains('hidden');
}

/* Снимаем только СВОИ узлы; легаси-полоса принадлежит разметке
   мини-плеера — ей возвращаем исходный вид. */
function releaseDom() {
  if (adopted) {
    adopted.classList.remove('mini-smooth-adopt');
    adopted.style.removeProperty('transform');
    adopted = null;
  }
  if (injected) { injected.remove(); injected = null; }
  if (head) { head.remove(); head = null; }
  fill = null;
  lastIn = -1;
  lastPaused = null;
}

function bind() {
  if (mini && mini.isConnected && fill && fill.isConnected && head && head.isConnected) return true;
  releaseDom();
  mini = document.querySelector(MINI_SEL);
  if (!mini) return false;
  ensureCss();

  const legacy = mini.querySelector(FILL_SEL);
  if (legacy) {
    adopted = legacy;
    legacy.classList.add('mini-smooth-adopt');
    fill = legacy;
  } else {
    /* Старых безымянных полосок быть не должно — гасим одноразовым замером */
    const mr = mini.getBoundingClientRect();
    mini.querySelectorAll('*').forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.height <= 6 && r.width >= mr.width * 0.5 && (r.top - mr.top) <= 8) {
        el.style.opacity = '0';
      }
    });
    injected = document.createElement('div');
    injected.className = 'mini-smooth';
    injected.setAttribute('aria-hidden', 'true');
    injected.innerHTML = '<i></i>';
    mini.appendChild(injected);
    fill = injected.firstElementChild;
  }

  /* Головка — ВСЕГДА, отдельным узлом: translateX не искажает свет. */
  head = document.createElement('i');
  head.className = 'mini-progress-head';
  head.dataset.mode = adopted ? 'adopt' : 'own';
  head.setAttribute('aria-hidden', 'true');
  head.innerHTML = HEAD_HTML;
  mini.appendChild(head);

  paint(clock.position());
  return true;
}

/* Каждый кадр: чистый transform, без порогов и без toFixed-квантования */
function paint(v) {
  if (isMiniHidden()) return;
  const p = P();
  const d = p.duration || 0;
  const f = d > 0 ? clamp(v / d, 0, 1) : 0;
  if (fill) fill.style.setProperty('transform', 'scaleX(' + f + ')', 'important');
  if (!head) return;
  head.style.setProperty('transform', 'translateX(' + (f * 100) + '%)', 'important');

  /* Гейт: нет позиции / трек доигран — свечения нет. */
  const gate = Math.round(clamp(Math.min(f * 90, (1 - f) * 45), 0, 1) * GATE_STEP) / GATE_STEP;
  if (gate !== lastIn) {
    lastIn = gate;
    head.style.setProperty('--mph-in', String(gate));
  }
  const paused = !p.playing;
  if (paused !== lastPaused) {
    lastPaused = paused;
    head.classList.toggle('is-paused', paused);
  }
}

function onRoute() {
  if (bind()) paint(clock.position());
}

function onVisibility() {
  if (!document.hidden) onRoute();
}

export function initMiniProgress() {
  if (alive) return destroyMiniProgress;
  alive = true;
  clock.init();
  console.log('[MiniProgress] полоса хотбара: общие часы + мягкое свечение головки');
  if (bind()) paint(clock.position());
  else {
    const host = document.getElementById('app') || document.body;
    mo = new MutationObserver(() => {
      if (bind()) {
        if (mo) { mo.disconnect(); mo = null; }
        paint(clock.position());
      }
    });
    mo.observe(host, { childList: true, subtree: true });
  }
  unFrame = clock.onFrame(paint);
  window.addEventListener('onyx:route', onRoute);
  window.addEventListener('onyx:density', onRoute);
  window.addEventListener('resize', onRoute);
  document.addEventListener('visibilitychange', onVisibility);
  return destroyMiniProgress;
}

export function destroyMiniProgress() {
  alive = false;
  if (mo) { mo.disconnect(); mo = null; }
  if (typeof unFrame === 'function') unFrame();
  unFrame = null;
  window.removeEventListener('onyx:route', onRoute);
  window.removeEventListener('onyx:density', onRoute);
  window.removeEventListener('resize', onRoute);
  document.removeEventListener('visibilitychange', onVisibility);
  releaseDom();
  mini = null;
  console.log('[MiniProgress] остановлен');
}

export default { initMiniProgress, destroyMiniProgress };