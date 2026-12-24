// js/utils/scrollRail.js
/* ============================================================
ONYX · Оверлей-индикатор прокрутки (замена нативной полосы).
Нативные полосы скрыты в css/scrollbars.css — контент получил всю
ширину. Ориентир в длинных списках (5000 треков) при этом терять
нельзя, поэтому позиция показывается тонкой линией ПОВЕРХ контента.

ПРИНЦИПЫ:
· НОЛЬ раскладки: линия — absolute-сиблинг скролл-контейнера внутри
  его родителя, pointer-events:none. Ни пикселя ширины не отнимает,
  тач-цели «⋯» и кнопки не перекрывает;
· НОЛЬ стоимости в покое: слушается только capture-'scroll' на
  document. Индикатор создаётся ЛЕНИВО для того контейнера, который
  реально прокрутили — список селекторов не поддерживается вручную
  и новые экраны работают сами;
· ОДИН rAF на кадр: сначала ВСЕ замеры, потом ВСЕ записи (height
  пишется только при смене, позиция — только transform), поэтому
  forced synchronous layout не возникает;
· Хост = прямой родитель. Если он static — вешаем .onyx-rail-host
  (position:relative не меняет раскладку) и снимаем при уборке.
  Так линия корректно живёт и внутри <dialog> (top-layer), и внутри
  трансформированной шторки — без ловушек position:fixed;
· Показ на время прокрутки, гашение через IDLE_MS. Уход экрана
  (router/dialog close) убирает осиротевшие линии.
Метрики берутся из токенов (--onyx-rail-slot/--onyx-rail-min),
цвета — из css/scrollbars.css. Тиры и reduced-motion уважаются.
============================================================ */
import perf from './perf.js';

const MIN_OVERFLOW = 8;     // px переполнения, ниже — индикатор не нужен
const MIN_HEIGHT = 80;      // не рисуем линию у крошечных контейнеров
const IDLE_MS = 900;        // через столько тишины гаснем
const MAX_RAILS = 8;        // одновременно живых линий (виртуальные списки)
const PRUNE_MS = 2000;

let alive = false;
let slot = 8;               // --onyx-rail-slot, читается один раз
let minThumb = 28;          // --onyx-rail-min
const rails = new Map();    // container → rec
const pending = new Set();  // контейнеры, которым нужен кадр
let raf = 0;
let lastPrune = 0;

function readTokens() {
  try {
    const cs = getComputedStyle(document.documentElement);
    const s = parseFloat(cs.getPropertyValue('--onyx-rail-slot'));
    const m = parseFloat(cs.getPropertyValue('--onyx-rail-min'));
    if (Number.isFinite(s) && s > 0) slot = s;
    if (Number.isFinite(m) && m > 0) minThumb = m;
  } catch (e) {
    console.warn('[ScrollRail] токены не прочитаны, беру дефолты:', e && e.message);
  }
}

function drop(container) {
  const rec = rails.get(container);
  if (!rec) return;
  rails.delete(container);
  pending.delete(container);
  if (rec.timer) { clearTimeout(rec.timer); rec.timer = 0; }
  try { rec.rail.remove(); } catch (_) { /* noop */ }
  if (rec.ownedHost && rec.host) {
    try { rec.host.classList.remove('onyx-rail-host'); } catch (_) { /* noop */ }
  }
}

function prune(force = false) {
  const now = performance.now();
  if (!force && now - lastPrune < PRUNE_MS && rails.size <= MAX_RAILS) return;
  lastPrune = now;
  for (const [container, rec] of rails) {
    if (!container.isConnected || !rec.host.isConnected) { drop(container); continue; }
  }
  /* Потолок: вытесняем самые давно не тронутые. */
  while (rails.size > MAX_RAILS) {
    let oldest = null, oldestAt = Infinity;
    for (const [c, r] of rails) if (r.at < oldestAt) { oldest = c; oldestAt = r.at; }
    if (!oldest) break;
    drop(oldest);
  }
}

/** Создать линию для контейнера (лениво, один раз). */
function ensure(container) {
  const hit = rails.get(container);
  if (hit) return hit;
  const host = container.parentElement;
  if (!host || host === document.documentElement) return null;

  let ownedHost = false;
  try {
    const pos = getComputedStyle(host).position;
    if (pos === 'static') { host.classList.add('onyx-rail-host'); ownedHost = true; }
  } catch (_) {
    host.classList.add('onyx-rail-host');
    ownedHost = true;
  }

  const rail = document.createElement('i');
  rail.className = 'onyx-scroll-rail';
  rail.setAttribute('aria-hidden', 'true');
  const thumb = document.createElement('i');
  thumb.className = 'onyx-scroll-thumb';
  rail.appendChild(thumb);
  host.appendChild(rail);

  const rec = { host, rail, thumb, ownedHost, timer: 0, sig: '', h: -1, at: performance.now() };
  rails.set(container, rec);
  return rec;
}

function invalidateGeometry() {
  for (const rec of rails.values()) rec.sig = '';
}

/* ---------- кадр: сначала замеры, потом записи ---------- */
function frame() {
  raf = 0;
  if (!alive) return;
  const list = [...pending];
  pending.clear();
  if (!list.length) return;

  const measures = [];
  /* ФАЗА 1 — только чтение DOM. */
  for (const container of list) {
    if (!container.isConnected) { drop(container); continue; }
    const clientH = container.clientHeight;
    const scrollH = container.scrollHeight;
    if (clientH < MIN_HEIGHT || scrollH - clientH <= MIN_OVERFLOW) {
      const rec = rails.get(container);
      if (rec) { rec.rail.classList.remove('is-on'); }
      continue;
    }
    const rec = ensure(container);
    if (!rec) continue;
    measures.push({
      container, rec, clientH, scrollH,
      top: container.offsetTop,
      left: container.offsetLeft,
      width: container.clientWidth,
      scrollTop: container.scrollTop,
    });
  }

  /* ФАЗА 2 — только запись. height пишется лишь при смене. */
  for (const m of measures) {
    const { container, rec, clientH, scrollH, top, left, width, scrollTop } = m;
    const sig = top + '|' + left + '|' + width + '|' + clientH + '|' + scrollH;
    if (sig !== rec.sig) {
      rec.sig = sig;
      rec.rail.style.top = top + 'px';
      rec.rail.style.height = clientH + 'px';
      rec.rail.style.left = Math.max(0, left + width - slot) + 'px';
    }
    const max = scrollH - clientH;
    let h = Math.round(clientH * clientH / scrollH);
    if (h < minThumb) h = minThumb;
    if (h > clientH) h = clientH;
    if (h !== rec.h) { rec.h = h; rec.thumb.style.height = h + 'px'; }
    const travel = Math.max(0, clientH - h);
    const y = max > 0 ? (scrollTop / max) * travel : 0;
    rec.thumb.style.transform = 'translate3d(0,' + y.toFixed(1) + 'px,0)';
    rec.rail.classList.add('is-on');
    rec.at = performance.now();

    if (rec.timer) clearTimeout(rec.timer);
    rec.timer = setTimeout(() => {
      rec.timer = 0;
      try { rec.rail.classList.remove('is-on'); } catch (_) { /* noop */ }
    }, IDLE_MS);
  }
  prune();
}

function schedule(container) {
  pending.add(container);
  if (!raf) raf = requestAnimationFrame(frame);
}

/* scroll не всплывает, но проходит фазу перехвата. */
function onScroll(e) {
  if (!alive) return;
  const t = e.target;
  if (!t || t.nodeType !== 1) return;      // document/htmL — корень не скроллится
  schedule(t);
}

function onLayout() {
  readTokens();
  invalidateGeometry();
  for (const c of rails.keys()) pending.add(c);
  if (pending.size && !raf) raf = requestAnimationFrame(frame);
}

function onRoute() {
  prune(true);
  onLayout();
}

function onVisibility() {
  if (document.hidden) {
    for (const rec of rails.values()) {
      if (rec.timer) { clearTimeout(rec.timer); rec.timer = 0; }
      try { rec.rail.classList.remove('is-on'); } catch (_) { /* noop */ }
    }
  }
}

/** Идемпотентная инициализация. Вызывается один раз из app.js. */
export function initScrollRails() {
  if (alive) return destroyScrollRails;
  alive = true;
  readTokens();
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  window.addEventListener('resize', onLayout);
  window.addEventListener('orientationchange', onLayout);
  window.addEventListener('onyx:density', onLayout);
  window.addEventListener('onyx:perf', onLayout);
  window.addEventListener('onyx:route', onRoute);
  document.addEventListener('visibilitychange', onVisibility);
  console.log('[ScrollRail] нативные полосы скрыты, оверлей-индикатор включён (тир ' + perf.getTier() + ')');
  return destroyScrollRails;
}

export function destroyScrollRails() {
  if (!alive) return;
  alive = false;
  if (raf) { cancelAnimationFrame(raf); raf = 0; }
  pending.clear();
  for (const container of [...rails.keys()]) drop(container);
  document.removeEventListener('scroll', onScroll, { capture: true });
  window.removeEventListener('resize', onLayout);
  window.removeEventListener('orientationchange', onLayout);
  window.removeEventListener('onyx:density', onLayout);
  window.removeEventListener('onyx:perf', onLayout);
  window.removeEventListener('onyx:route', onRoute);
  document.removeEventListener('visibilitychange', onVisibility);
  console.log('[ScrollRail] индикаторы сняты');
}

export default { initScrollRails, destroyScrollRails };