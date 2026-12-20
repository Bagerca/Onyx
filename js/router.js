// js/router.js
/* ============================================================
ONYX · Hash-роутер. URL управляет интерфейсом: #/track/:id,
#/editor?file=... (query парсится). Строгий SPA.
Прокрутка каждого скролл-контейнера запоминается на выходе
и восстанавливается при возврате на маршрут.
СИСТЕМНАЯ КНОПКА «НАЗАД»:
· записи истории штампуются индексом {onyxIdx} в history.state;
прямая навигация — history.pushState (URL по-прежнему #/route),
поэтому canGoBack() точный: history.length учитывает «будущие»
записи и врал после возврата назад («залипание» Back);
· back(fallback) идёт назад только пока индекс > 0;
· handle() защищён токеном: устаревшее монтирование не перетирает
свежий экран, ресурсы устаревшей вьюхи освобождаются.
Внешние смены hash (deep-link, legacy-алиас триммера) по-прежнему
ловит единственный слушатель hashchange — двойного mount нет:
pushState событие hashchange НЕ порождает.

replaceSilent(path) — тихая замена URL БЕЗ cleanup/mount: живые
экраны (плеер) приводят адрес к своему текущему субъекту, не
сбрасывая состояние и не растив историю. detail.silent=true.
navKind() — вид последней навигации: 'initial' | 'push' |
'replace' | 'reload' | 'back' | 'forward' | 'history'. Возврат по
истории — восстановление места, а не команда «играй этот id».
============================================================ */
import { rememberScroll, restoreScroll } from './utils/scrollMemory.js';

const routes = [];
const SCROLL_SEL = '.view-scroll, .vlist, .player-view';
let outlet = null, cleanup = null, notFound = null, currentPath = '/';
let scrollStops = [];
let navIdx = 0;          // глубина НАШЕЙ истории: 0 = корневая запись
let handleToken = 0;     // защита от устаревшего монтирования
let lastNavKind = 'initial';

function parse() {
  const raw = (location.hash || '#/').slice(1);
  const [path, qs] = raw.split('?');
  const query = {};
  if (qs) new URLSearchParams(qs).forEach((v, k) => { query[k] = v; });
  return { path: path || '/', segments: (path || '/').split('/').filter(Boolean), query };
}

function match(segments) {
  for (const r of routes) {
    const pat = r.pattern.split('/').filter(Boolean);
    if (pat.length !== segments.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < pat.length; i++) {
      if (pat[i].startsWith(':')) params[pat[i].slice(1)] = decodeURIComponent(segments[i]);
      else if (pat[i] !== segments[i]) { ok = false; break; }
    }
    if (ok) return { route: r, params };
  }
  return null;
}

function scrollKey(path, el, i) {
  const cls = (typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] : '') || el.tagName.toLowerCase();
  return `${path}::${cls}::${i}`;
}

function stopScrollTracking() {
  scrollStops.forEach(fn => { try { fn(); } catch (e) { console.warn('[Router] scroll stop', e); } });
  scrollStops = [];
}

function startScrollTracking(path) {
  if (!outlet) return;
  const els = Array.from(outlet.querySelectorAll(SCROLL_SEL));
  scrollStops = els.map((el, i) => {
    const key = scrollKey(path, el, i);
    restoreScroll(key, el);
    return rememberScroll(key, el);
  });
  // Виртуальные списки перерисовывают окно под восстановленный offset
  els.forEach(el => { if (el.scrollTop > 0) el.dispatchEvent(new Event('scroll')); });
}

/** Синхронизация индекса с history.state (back/forward/внешние смены). */
function syncNavState() {
  let st = null;
  try { st = history.state; } catch (_) { /* noop */ }
  if (st && Number.isInteger(st.onyxIdx)) { navIdx = st.onyxIdx; return; }
  try { history.replaceState({ ...(st && typeof st === 'object' ? st : {}), onyxIdx: navIdx }, ''); }
  catch (e) { console.warn('[Router] stamp state:', e && e.message); }
}

/** Индекс записи, на которую нас привела история (null — внешняя смена). */
function historyIdx() {
  try {
    const st = history.state;
    if (st && Number.isInteger(st.onyxIdx)) return st.onyxIdx;
  } catch (_) { /* noop */ }
  return null;
}

/* Единственный слушатель hashchange: сначала классифицируем переход,
   потом монтируем. Back/forward отличаются индексом записи. */
function onHashChange() {
  const idx = historyIdx();
  lastNavKind = idx == null ? 'history'
    : idx < navIdx ? 'back'
      : idx > navIdx ? 'forward'
        : 'history';
  handle();
}

async function handle() {
  const mine = ++handleToken;
  const { path, segments, query } = parse();
  syncNavState();
  currentPath = path;
  stopScrollTracking();
  if (cleanup) { try { cleanup(); } catch (e) { console.warn('[Router] cleanup', e); } cleanup = null; }
  outlet.innerHTML = '';
  const m = match(segments);
  const ctx = { params: m ? m.params : {}, query, path };
  try {
    const fn = m ? m.route.handler : notFound;
    const result = fn ? await fn(outlet, ctx) : null;
    if (mine !== handleToken) {
      // Пока монтировались — стартовала более новая навигация.
      // DOM уже снесён свежим handle(); освобождаем ресурсы сами.
      if (typeof result === 'function') { try { result(); } catch (e) { console.warn('[Router] stale cleanup', e); } }
      return;
    }
    cleanup = typeof result === 'function' ? result : null;
  } catch (e) {
    console.error('[Router] ошибка монтирования', path, e);
    if (mine !== handleToken) return;
    outlet.innerHTML = `<section class="view"><div class="empty"><div class="empty-title">Ошибка экрана</div><div class="empty-text">${String(e && e.message || e)}</div></div></section>`;
  }
  if (mine !== handleToken) return;
  startScrollTracking(path);
  const title = m && m.route.title ? m.route.title : 'Onyx';
  document.title = `${title} — Onyx`;
  window.dispatchEvent(new CustomEvent('onyx:route', { detail: { path } }));
}

export function register(pattern, handler, title = '') { routes.push({ pattern, handler, title }); }
export function setNotFound(fn) { notFound = fn; }

export function navigate(path, replace = false) {
  if (replace) {
    lastNavKind = 'replace';
    try { history.replaceState({ onyxIdx: navIdx }, '', '#' + path); }
    catch (e) { console.warn('[Router] replaceState:', e && e.message); }
    handle();
    return;
  }
  if (location.hash === '#' + path) { lastNavKind = 'push'; handle(); return; }
  const next = navIdx + 1;
  lastNavKind = 'push';
  try {
    history.pushState({ onyxIdx: next }, '', '#' + path);
    navIdx = next;
    handle();
  } catch (e) {
    // Экзотическое окружение без pushState — старый путь через hashchange.
    console.warn('[Router] pushState недоступен, fallback на hash:', e && e.message);
    location.hash = path;
  }
}

/**
 * Тихая замена URL без перемонтирования экрана.
 * История не растёт (replaceState с тем же onyxIdx), cleanup/mount
 * НЕ вызываются — обложка, пульс, скролл и фокус живут.
 * @returns {boolean} true — адрес изменён
 */
export function replaceSilent(path) {
  const next = String(path || '');
  if (!next || next === currentPath) return false;
  try { history.replaceState({ onyxIdx: navIdx }, '', '#' + next); }
  catch (e) { console.warn('[Router] replaceSilent:', e && e.message); return false; }
  currentPath = next;
  stopScrollTracking();
  startScrollTracking(next);
  window.dispatchEvent(new CustomEvent('onyx:route', { detail: { path: next, silent: true } }));
  console.log('[Router] URL приведён к живому состоянию:', next);
  return true;
}

/** Вид последней навигации (для экранов с живым состоянием). */
export function navKind() { return lastNavKind; }

/** Точный «можно назад»: индекс нашей истории, а не history.length. */
export function canGoBack() { return navIdx > 0; }

/** Единый «Назад»: история браузера, иначе fallback-маршрут. */
export function back(fallback = '/library') {
  if (navIdx > 0) history.back();
  else navigate(fallback);
}

export function reload() { lastNavKind = 'reload'; handle(); }
export function current() { return currentPath; }

export function start(el) {
  outlet = el;
  lastNavKind = 'initial';
  window.addEventListener('hashchange', onHashChange);
  handle();
}

export default { register, setNotFound, navigate, replaceSilent, navKind, back, canGoBack, reload, current, start };