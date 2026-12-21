// js/components/miniProgress.js
/* ============================================================
ONYX · Полоса хотбара (мини-плеера).
Позицию даёт PlaybackClock (общие часы приложения) — скорость
полосы ровная 1×, без рывков на тиках натива. Пишем transform с
!important, чтобы перекрывать любые width/transform-записи
оболочки в любом порядке кадров. Только композитор, ноль layout.
ИЗМЕНЕНО: КОНЧИК — ОБЩАЯ ТЕХНОЛОГИЯ components/sliderTip.
Локальные HEAD_HTML, GATE_STEP, расчёт гейта и запись --mph-in
удалены: структура кончика, правило гейта и кожа теперь ОДНИ на
хотбар, перемотку и громкость (sliderTip + .onyx-tip* в
css/components/controls.css). Здесь осталось только то, что
принадлежит хотбару:
· усыновление легаси-полосы [data-mini-progress] (или своя
  .mini-smooth, если разметка без полосы);
· transform полосы (scaleX) — её кончик не заменяет;
· монтаж кончика в режиме frame (transform носителей пишет JS,
  позиция из PlaybackClock) и data-mode для высоты дорожки:
  adopt 2px / own 3px;
· пауза → setCool: жар остывает плавно (opacity в коже), форма
  конца сохраняется — резкого «выключения» больше нет.
ИЗМЕНЕНО (ФИКС «линия хотбара становится жирной и рассеянной»):
1) СВЕЧЕНИЕ УБРАНО С МАСШТАБИРУЕМОГО ЭЛЕМЕНТА. И легаси
   .mini-progress, и свой .mini-smooth > i несут box-shadow, а
   мы масштабируем их scaleX(f). Тень масштабировалась ВМЕСТЕ с
   полосой: на малом прогрессе 8px blur сжимался по горизонтали в
   яркий вертикальный мазок, на большом — раздувал 2px линию в
   рассеянную полосу. Теперь полоса — чистый градиентный
   прямоугольник (кожа в shell.css), а свет даёт кончик.
   .mini-smooth-adopt дополнительно гасит box-shadow !important —
   любой сторонний скин легаси-полосы больше не «толстеет».
2) СЛОЙ НЕ ПРОМОУТИТСЯ ВЕЧНО. will-change снят с самой карточки
   (shell.css) — он мыл волосяную линию и SVG-иконки на дробных
   координатах. Здесь он остался только у полосы (чистый
   прямоугольник без текста — его масштабирование безопасно).
3) ГАБАРИТЫ КОНЧИКА. Хотбар задаёт свои --tip-clip/--tip-trail-h/
   --tip-cap (shell.css): клип больше не 6× высоты дорожки.
ИЗМЕНЕНО (ФИКС «после возврата с плеера полоса стоит мёртвая»):
paint() больше НЕ выходит по isMiniHidden(). Порядок слушателей
onyx:route таков, что miniProgress красит полосу ДО того, как
miniPlayer снимет .hidden: прежний ранний выход съедал кадр, а
на паузе PlaybackClock не крутит rAF — следующего кадра не было,
и линия оставалась нулевой/устаревшей до возобновления игры.
Теперь кадр пишется всегда (мемо lastF не даёт лишних записей),
плюс добавлен пересчёт по onyx:perf и по возврату из фона.
ИЗМЕНЕНО (защита от дублей и «слепой» порчи разметки):
· перед монтажом снимаются осиротевшие .onyx-tip внутри хотбара
  (повторный bind после частичного сноса DOM больше не плодит
  второй кончик поверх первого);
· удалён цикл, который вслепую ставил opacity:0 ЛЮБОМУ низкому
  широкому элементу у верхней кромки — под него попадал и наш
  собственный кончик. Фолбэк теперь трогает только бездетные
  элементы-полосы и никогда — узлы технологии .onyx-tip*;
· инжект CSS версионируется (data-v): правка кожи доезжает без
  перезапуска вкладки, старый узел снимается.
Мемо lastF сохранён: на сталле/паузе идентичный кадр не пишется.
Левый хвост на малой позиции обрезается overflow:hidden самого
.miniplayer — по пустой дорожке свечение не рисуется.
============================================================ */
import store from '../store.js';
import { clamp } from '../utils/helpers.js';
import * as clock from '../utils/playbackClock.js';
import { mountTip } from './sliderTip.js';

const MINI_SEL = '.miniplayer, [data-miniplayer], .mini-player';
const FILL_SEL = [
'[data-mini-progress] > i', '[data-mini-progress] > span', '[data-mini-progress] > div',
'[data-mini-bar] > i', '[data-mini-bar] > span',
'.mini-progress > i', '.miniplayer-progress > i', '.mini-fill', '[data-mini-fill]',
'[data-mini-progress]', '[data-mini-bar]', '.mini-progress', '.miniplayer-progress'
].join(', ');
const TIP_SEL = '.onyx-tip';
const CSS_ID = 'onyx-mini-smooth-css';
const CSS_VERSION = '3';
/* Полоса БЕЗ box-shadow: она масштабируется scaleX, тень бы ехала
   вместе с ней и превращала линию в рассеянный мазок. */
const CSS = [
'.mini-smooth{position:absolute;left:0;right:0;top:0;height:3px;overflow:hidden;pointer-events:none;z-index:2;border-radius:var(--radius-l) var(--radius-l) 0 0}',
'.mini-smooth > i{position:absolute;inset:0;background:linear-gradient(90deg,var(--accent-soft),var(--accent));box-shadow:none;transform-origin:left center;transform:scaleX(0);will-change:transform}',
'.mini-smooth-adopt{width:100%!important;max-width:none!important;box-shadow:none!important;transform-origin:left center!important;transition:none!important;will-change:transform}',
'.mini-smooth-adopt *{width:100%!important;max-width:none!important;box-shadow:none!important;transform:none!important;transition:none!important}'
].join('');

let alive = false, mo = null, unFrame = null;
let mini = null, fill = null, tip = null, injected = null, adopted = null;
let lastF = -1;

const P = () => store.get().player || {};

/* Версионируемый инжект: правка кожи доезжает без перезагрузки. */
function ensureCss() {
  try {
    const existing = document.getElementById(CSS_ID);
    if (existing && existing.dataset.v === CSS_VERSION) return;
    if (existing) existing.remove();
    const st = document.createElement('style');
    st.id = CSS_ID;
    st.dataset.v = CSS_VERSION;
    st.textContent = CSS;
    document.head.appendChild(st);
  } catch (e) {
    console.warn('[MiniProgress] стиль полосы не подключён:', e && e.message);
  }
}

/* Осиротевшие кончики: повторный bind не должен плодить второй
   .onyx-tip поверх первого (два клипа = двойное свечение). */
function dropStrayTips() {
  if (!mini) return;
  try {
    const mine = tip && tip.el;
    mini.querySelectorAll(TIP_SEL).forEach(el => {
      if (mine && el === mine) return;
      el.remove();
      console.warn('[MiniProgress] снят осиротевший кончик полосы');
    });
  } catch (e) {
    console.warn('[MiniProgress] уборка кончиков:', e && e.message);
  }
}

/* Снимаем только СВОИ узлы; легаси-полоса принадлежит разметке
   мини-плеера — ей возвращаем исходный вид. */
function releaseDom() {
  if (adopted) {
    try {
      adopted.classList.remove('mini-smooth-adopt');
      adopted.style.removeProperty('transform');
    } catch (e) { console.warn('[MiniProgress] release adopt', e && e.message); }
    adopted = null;
  }
  if (injected) { try { injected.remove(); } catch (_) { /* noop */ } injected = null; }
  if (tip) { try { tip.destroy(); } catch (_) { /* noop */ } tip = null; }
  fill = null;
  lastF = -1;
  dropStrayTips();
}

/* Фолбэк-разметка без легаси-полосы: гасим ТОЛЬКО похожие на
   полосу бездетные элементы. Прежняя версия слепила opacity:0
   любому низкому широкому узлу — в том числе нашему кончику. */
function hideLegacyStrokes() {
  if (!mini) return;
  try {
    const mr = mini.getBoundingClientRect();
    if (!mr.width) return;
    let hidden = 0;
    mini.querySelectorAll('*').forEach(el => {
      if (el.closest(TIP_SEL)) return;          // технология кончика неприкосновенна
      if (el.children.length) return;           // только пустые «штрихи»
      if (el.tagName === 'svg' || el.tagName === 'IMG') return;
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.height <= 6 && r.width >= mr.width * 0.5 && (r.top - mr.top) <= 8) {
        el.style.opacity = '0';
        hidden++;
      }
    });
    if (hidden) console.log('[MiniProgress] погашено легаси-штрихов:', hidden);
  } catch (e) {
    console.warn('[MiniProgress] фолбэк-разметка:', e && e.message);
  }
}

function legacyFill() {
  try { return mini.querySelector(FILL_SEL); }
  catch (e) { console.warn('[MiniProgress] селектор полосы', e && e.message); return null; }
}

function bind() {
  if (mini && mini.isConnected && fill && fill.isConnected && tip && tip.el && tip.el.isConnected) return true;
  releaseDom();
  mini = document.querySelector(MINI_SEL);
  if (!mini) return false;
  ensureCss();
  const legacy = legacyFill();
  if (legacy) {
    adopted = legacy;
    legacy.classList.add('mini-smooth-adopt');
    fill = legacy;
  } else {
    hideLegacyStrokes();
    injected = document.createElement('div');
    injected.className = 'mini-smooth';
    injected.setAttribute('aria-hidden', 'true');
    injected.innerHTML = '<i></i>';
    mini.appendChild(injected);
    fill = injected.firstElementChild;
  }
  dropStrayTips();
  /* Кончик — общий компонент, режим frame: transform пишет JS.
     Габариты по data-mode задаёт shell.css. */
  tip = mountTip(mini, { frame: true, mode: adopted ? 'adopt' : 'own' });
  lastF = -1;
  paint(clock.position());
  console.log('[MiniProgress] полоса привязана:', adopted ? 'легаси 2px (adopt)' : 'своя 3px (own)');
  return true;
}

/* Каждый кадр: чистый transform, без порогов и без toFixed.
   Пишем ДАЖЕ когда хотбар скрыт: мемо не даёт лишних записей,
   зато при возврате на экран линия уже актуальна (на паузе
   PlaybackClock не крутит rAF и второго шанса не будет). */
function paint(v) {
  if (!alive || !mini || !tip) return;
  const p = P();
  const d = p.duration || 0;
  const f = d > 0 ? clamp(v / d, 0, 1) : 0;
  if (f !== lastF) {
    lastF = f;
    if (fill) {
      try { fill.style.setProperty('transform', 'scaleX(' + f + ')', 'important'); }
      catch (e) { console.warn('[MiniProgress] transform полосы', e && e.message); }
    }
  }
  /* Драйвер мемоизирован сам: повторный вызов не пишет DOM. */
  tip.update(f);
  tip.setCool(!p.playing);
}

function repaint() {
  if (!alive) return;
  if (bind()) paint(clock.position());
}

function onRoute() { repaint(); }

function onVisibility() { if (!document.hidden) repaint(); }

export function initMiniProgress() {
  if (alive) return destroyMiniProgress;
  alive = true;
  try { clock.init(); }
  catch (e) { console.warn('[MiniProgress] clock.init', e && e.message); }
  console.log('[MiniProgress] полоса хотбара: общие часы + общий живой кончик (без тени на scaleX)');
  if (bind()) paint(clock.position());
  else {
    const host = document.getElementById('app') || document.body;
    try {
      mo = new MutationObserver(() => {
        if (!bind()) return;
        if (mo) { mo.disconnect(); mo = null; }
        paint(clock.position());
      });
      mo.observe(host, { childList: true, subtree: true });
    } catch (e) {
      console.warn('[MiniProgress] наблюдатель разметки:', e && e.message);
    }
  }
  unFrame = clock.onFrame(paint);
  window.addEventListener('onyx:route', onRoute);
  window.addEventListener('onyx:density', onRoute);
  window.addEventListener('onyx:perf', onRoute);
  window.addEventListener('resize', onRoute);
  document.addEventListener('visibilitychange', onVisibility);
  return destroyMiniProgress;
}

export function destroyMiniProgress() {
  alive = false;
  if (mo) { try { mo.disconnect(); } catch (_) { /* noop */ } mo = null; }
  if (typeof unFrame === 'function') { try { unFrame(); } catch (_) { /* noop */ } }
  unFrame = null;
  window.removeEventListener('onyx:route', onRoute);
  window.removeEventListener('onyx:density', onRoute);
  window.removeEventListener('onyx:perf', onRoute);
  window.removeEventListener('resize', onRoute);
  document.removeEventListener('visibilitychange', onVisibility);
  releaseDom();
  mini = null;
  try {
    const st = document.getElementById(CSS_ID);
    if (st) st.remove();
  } catch (_) { /* noop */ }
  console.log('[MiniProgress] остановлен');
}

export default { initMiniProgress, destroyMiniProgress };