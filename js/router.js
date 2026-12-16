/* ============================================================
ONYX · Hash-роутер. URL управляет интерфейсом: #/track/:id,
#/editor?file=... (query парсится). Строгий SPA.
Прокрутка каждого скролл-контейнера запоминается на выходе
и восстанавливается при возврате на маршрут.
Новое: back(fallback) — единый «Назад» вместо трёх копий
history.length>1 ? back() : navigate('/library') во вьюхах.
============================================================ */
import { rememberScroll, restoreScroll } from './utils/scrollMemory.js';

const routes = [];
const SCROLL_SEL = '.view-scroll, .vlist, .player-view';
let outlet = null, cleanup = null, notFound = null, currentPath = '/';
let scrollStops = [];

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

async function handle() {
  const { path, segments, query } = parse();
  currentPath = path;
  stopScrollTracking();
  if (cleanup) { try { cleanup(); } catch (e) { console.warn('[Router] cleanup', e); } cleanup = null; }
  outlet.innerHTML = '';
  const m = match(segments);
  const ctx = { params: m ? m.params : {}, query, path };
  try {
    const fn = m ? m.route.handler : notFound;
    const result = fn ? await fn(outlet, ctx) : null;
    cleanup = typeof result === 'function' ? result : null;
  } catch (e) {
    console.error('[Router] ошибка монтирования', path, e);
    outlet.innerHTML = `<section class="view"><div class="empty"><div class="empty-title">Ошибка экрана</div><div class="empty-text">${String(e && e.message || e)}</div></div></section>`;
  }
  startScrollTracking(path);
  const title = m && m.route.title ? m.route.title : 'Onyx';
  document.title = `${title} — Onyx`;
  window.dispatchEvent(new CustomEvent('onyx:route', { detail: { path } }));
}

export function register(pattern, handler, title = '') { routes.push({ pattern, handler, title }); }
export function setNotFound(fn) { notFound = fn; }

export function navigate(path, replace = false) {
  if (replace) { history.replaceState(null, '', '#' + path); handle(); }
  else if (location.hash === '#' + path) handle();
  else location.hash = path;
}

/** Единый «Назад»: история браузера, иначе fallback-маршрут. */
export function back(fallback = '/library') {
  if (history.length > 1) history.back();
  else navigate(fallback);
}

export function reload() { handle(); }
export function current() { return currentPath; }

export function start(el) {
  outlet = el;
  window.addEventListener('hashchange', handle);
  handle();
}

export default { register, setNotFound, navigate, back, reload, current, start };