// js/utils/backdrop.js
/* ============================================================
   ONYX · Backdrop v2 — «стекло» фона плеера + runtime-фикс полосы.

   1) ЗАПЕКАНИЕ: гауссов blur делается ОДИН раз при генерации
      миниатюры (canvas ctx.filter), а не per-frame на GPU.
      Растяжка мягкой картинки = плавный glass без пикселей.
      Пайплайн: decode → downscale ~320px → blur с overscan-кропом
      → JPEG ~160px (~10 КБ) → кэш IndexedDB (ключ bd2:).
      Старые пиксельные записи bd: игнорируются (их вытеснит LRU).

   2) RUNTIME: критические структурные правила инжектятся инлайном
      (не зависят от загрузки css/player-glass.css — прошлый фикс
      мог просто не доехать до APK), плюс на <html> выставляется
      флаг data-onyx-screen="player" по событию роутера. Это снимает
      скроллбары/gutter у ВСЕХ узлов, включая корень документа,
      где и жила чёрная полоса (см. диагноз в css/player-glass.css).

   3) QA: window.__ONYX_GLASS__.diagnose() — реальная диагностика
      остаточной полосы: кто не доходит до правого края и кто скроллится.
   ============================================================ */

export const BD_CACHE_PREFIX = 'bd2:';

const BD_SIZE = 160;        // сторона запекаемой миниатюры
const BD_BLUR = 10;         // sigma размытия на этапе запекания
const BD_OVERSCAN = 1.3;    // кроп источника, чтобы кайма blur не попадала в кадр
const URL_CACHE_CAP = 24;   // сколько blob-URL фонов держим в памяти

/* coverKey -> { url, prebaked } */
const bdUrls = new Map();
/* coverKey -> Promise (дедупликация параллельных запросов) */
const bdPending = new Map();

let runtimeReady = false;

/* Критический минимум: корень документа + скроллбары экрана плеера.
   Дублирует структурную часть css/player-glass.css намеренно —
   работает даже если файл стилей не попал в сборку. Цветов нет. */
const CRITICAL_CSS = [
  'html{margin:0;padding:0;overflow-x:hidden;scrollbar-width:none;-ms-overflow-style:none;scrollbar-gutter:auto;background:var(--bg)}',
  'html::-webkit-scrollbar{width:0!important;height:0!important;display:none!important;background:transparent!important}',
  'body{margin:0;padding:0;scrollbar-width:none;-ms-overflow-style:none;scrollbar-gutter:auto;background:var(--bg)}',
  'body::-webkit-scrollbar{width:0!important;height:0!important;display:none!important;background:transparent!important}',
  '#app,.app,.app-shell,.shell,#root{max-width:100%;box-sizing:border-box}',
  '[data-onyx-screen="player"],[data-onyx-screen="player"] body,[data-onyx-screen="player"] *{scrollbar-width:none!important;-ms-overflow-style:none!important;scrollbar-gutter:auto!important}',
  '[data-onyx-screen="player"]::-webkit-scrollbar,[data-onyx-screen="player"] body::-webkit-scrollbar,[data-onyx-screen="player"] *::-webkit-scrollbar{width:0!important;height:0!important;display:none!important;background:transparent!important}',
  '[data-onyx-screen="player"] .player-view .player-backdrop{position:fixed;inset:0;width:auto;height:auto}'
].join('\n');

/* ---------- runtime: стили + флаг экрана ---------- */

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

/* Однократная проверка: фон обязан доходить до правого края вьюпорта. */
function verifyCoverage() {
  requestAnimationFrame(() => {
    try {
      const bd = document.querySelector('.player-view .player-backdrop');
      if (!bd) return;
      const gap = document.documentElement.clientWidth - Math.round(bd.getBoundingClientRect().right);
      if (gap > 2) {
        console.warn('[Backdrop] фон не доходит до правого края на ' + gap +
          'px — запусти window.__ONYX_GLASS__.diagnose() для списка виновников');
      } else {
        console.log('[Backdrop] фон перекрывает вьюпорт полностью, полосы нет');
      }
    } catch (e) {
      console.warn('[Backdrop] проверка покрытия:', e && e.message);
    }
  });
}

/** Инжект критических правил, подключение glass-слоя, слушатели роутера.
 *  // TODO: Future Enhancement — подключить <link> статически в index.html. */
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

/* ---------- утилиты запекания ---------- */

async function decode(blob) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(blob); }
    catch (e) { console.warn('[Backdrop] createImageBitmap → fallback Image:', e && e.message); }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
    img.src = url;
  });
}

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') {
    try { return new OffscreenCanvas(w, h); } catch (_) { /* fallthrough */ }
  }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

async function canvasToBlob(canvas, type, quality) {
  if (typeof canvas.convertToBlob === 'function') {
    return canvas.convertToBlob({ type, quality });
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob(b => b ? resolve(b) : reject(new Error('toBlob failed')), type, quality);
  });
}

let filterSupport = null;
function supportsFilter(ctx) {
  if (filterSupport !== null) return filterSupport;
  try {
    ctx.filter = 'blur(1px)';
    filterSupport = (ctx.filter === 'blur(1px)');
  } catch (_) { filterSupport = false; }
  try { ctx.filter = 'none'; } catch (_) { /* noop */ }
  console.log('[Backdrop] canvas ctx.filter поддерживается:', filterSupport);
  return filterSupport;
}

/**
 * Запекает размытие в саму картинку. Разовая операция (~10–20 мс),
 * результат кэшируется — per-frame фильтров нет.
 * @param {Blob} blob — исходная обложка (например, 300px из ensureCover)
 * @param {{size?: number, blur?: number}} opts
 * @returns {Promise<Blob>} JPEG-миниатюра с запечённым blur
 */
export async function bakeBackdrop(blob, opts = {}) {
  const size = Math.max(64, opts.size || BD_SIZE);
  const blur = Math.max(2, opts.blur ?? BD_BLUR);
  const t0 = performance.now();

  const src = await decode(blob);
  try {
    const sw = src.width || src.naturalWidth || 1;
    const sh = src.height || src.naturalHeight || 1;

    /* Проход 1: дешёвый даунскейл до промежуточного (~size*2) */
    const mid = size * 2;
    const k = Math.min(1, mid / Math.max(sw, sh));
    const mw = Math.max(1, Math.round(sw * k));
    const mh = Math.max(1, Math.round(sh * k));
    const c1 = makeCanvas(mw, mh);
    const x1 = c1.getContext('2d');
    x1.imageSmoothingEnabled = true;
    x1.imageSmoothingQuality = 'high';
    x1.drawImage(src, 0, 0, mw, mh);

    /* Проход 2: blur рисуем в канвас с полями pad, затем кропаем центр —
       иначе гауссов «хвост» у краёв даёт тёмную кайму после JPEG. */
    const pad = Math.ceil(blur * 3);
    const big = size + pad * 2;
    const c2 = makeCanvas(big, big);
    const x2 = c2.getContext('2d');
    x2.imageSmoothingEnabled = true;
    x2.imageSmoothingQuality = 'high';

    const side = Math.min(mw, mh) / BD_OVERSCAN;
    const sx = (mw - side) / 2;
    const sy = (mh - side) / 2;
    const canFilter = supportsFilter(x2);

    if (canFilter) {
      x2.filter = 'blur(' + blur + 'px) saturate(1.2)';
      x2.drawImage(c1, sx, sy, side, side, pad, pad, size, size);
      x2.filter = 'none';
    } else {
      /* Fallback для старых WebView без ctx.filter: 9-tap box blur. */
      console.warn('[Backdrop] ctx.filter недоступен — 9-tap box blur');
      const r = Math.max(2, Math.round(blur * 0.8));
      x2.globalAlpha = 1 / 9;
      for (const dx of [-r, 0, r]) {
        for (const dy of [-r, 0, r]) {
          x2.drawImage(c1, sx, sy, side, side, pad + dx, pad + dy, size, size);
        }
      }
      x2.globalAlpha = 1;
    }

    const c3 = makeCanvas(size, size);
    const x3 = c3.getContext('2d');
    x3.drawImage(c2, pad, pad, size, size, 0, 0, size, size);

    /* Прозрачные PNG JPEG-энкодер сведёт на чёрный — как тёмный плеер */
    const out = await canvasToBlob(c3, 'image/jpeg', 0.72);
    console.log('[Backdrop] запечён фон ' + size + 'px, blur=' + (canFilter ? blur : '9-tap') +
      ', ' + Math.round(performance.now() - t0) + 'мс, ' + out.size + ' Б');
    return out;
  } finally {
    if (typeof src.close === 'function') src.close();
  }
}

/* ---------- пайплайн для плеера ---------- */

function finish(key, url, prebaked) {
  const res = { url, prebaked };
  if (key) {
    bdUrls.set(key, res);
    if (bdUrls.size > URL_CACHE_CAP) {
      const first = bdUrls.keys().next().value;
      const old = bdUrls.get(first);
      if (old && old.url) URL.revokeObjectURL(old.url);
      bdUrls.delete(first);
    }
  }
  return res;
}

/**
 * Фон плеера для трека: кэш → запекание → fallback на сырую обложку.
 * @param {object} track
 * @param {{ensureCover: Function, covers: {get: Function, put: Function}}} deps
 * @returns {Promise<{url: string, prebaked: boolean}|null>}
 */
export async function playerBackdrop(track, { ensureCover, covers }) {
  ensureGlassStyles();
  scheduleSync();
  if (!track) return null;

  const key = track.coverKey || null;
  if (key && bdUrls.has(key)) return bdUrls.get(key);
  if (key && bdPending.has(key)) return bdPending.get(key);

  const job = (async () => {
    try {
      /* 1) Кэш IndexedDB (новый префикс — старые bd: не читаем) */
      if (key && covers) {
        try {
          const rec = await covers.get(BD_CACHE_PREFIX + key);
          if (rec && rec.blob) return finish(key, URL.createObjectURL(rec.blob), true);
        } catch (e) { console.warn('[Backdrop] чтение кэша:', e && e.message); }
      }

      /* 2) Исходник: ensureCover сам извлечёт/восстановит обложку (300px) */
      const srcUrl = await ensureCover(track);
      if (!srcUrl) return null;

      const blob = await (await fetch(srcUrl)).blob();
      const baked = await bakeBackdrop(blob);

      /* ensureCover мог только что создать coverKey — берём свежий */
      const finalKey = track.coverKey || key;
      if (finalKey && covers) {
        try { await covers.put(BD_CACHE_PREFIX + finalKey, baked); }
        catch (e) { console.warn('[Backdrop] кэш не записан:', e && e.message); }
      }
      return finish(finalKey, URL.createObjectURL(baked), true);
    } catch (e) {
      console.warn('[Backdrop] запекание не удалось, отдаю сырую обложку:', e && e.message);
      try {
        const u = await ensureCover(track);
        return u ? { url: u, prebaked: false } : null;
      } catch (_) { return null; }
    } finally {
      if (key) bdPending.delete(key);
    }
  })();

  if (key) bdPending.set(key, job);
  return job;
}

/** Полный сброс кэша фонов (кнопка «очистить кэш» в настройках). */
export function clearBackdropCache() {
  for (const rec of bdUrls.values()) {
    if (rec && rec.url) URL.revokeObjectURL(rec.url);
  }
  bdUrls.clear();
  bdPending.clear();
  console.log('[Backdrop] кэш фонов сброшен');
}

/* ---------- QA: чем вызвана остаточная полоса ---------- */

/**
 * Реальная диагностика: переполнение корня, поля body, узлы, которые
 * не доходят до правого края, и контейнеры со своей прокруткой.
 * Вызов: window.__ONYX_GLASS__.diagnose()
 */
export function diagnose() {
  const de = document.documentElement;
  const clientW = de.clientWidth;
  const bodyCS = getComputedStyle(document.body);
  const report = {
    viewport: {
      innerWidth: window.innerWidth,
      clientWidth: clientW,
      rootScrollbarPx: window.innerWidth - clientW
    },
    rootOverflowX: de.scrollWidth - clientW,
    rootOverflowY: de.scrollHeight - de.clientHeight,
    bodyMargin: bodyCS.margin,
    bodyPadding: bodyCS.padding,
    screenFlag: de.getAttribute('data-onyx-screen'),
    criticalStyle: !!document.getElementById('onyx-glass-critical'),
    glassLink: !!document.getElementById('onyx-player-glass'),
    suspects: []
  };

  const nodes = document.querySelectorAll('body *');
  for (const el of nodes) {
    const r = el.getBoundingClientRect();
    if (r.width < clientW * 0.5 || r.height < 40) continue;
    const cs = getComputedStyle(el);
    const scrollableY = el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(cs.overflowY);
    const gap = clientW - Math.round(r.right);
    if (gap > 2 || scrollableY) {
      const cls = typeof el.className === 'string' && el.className.trim()
        ? '.' + el.className.trim().split(/\s+/).join('.')
        : '';
      report.suspects.push({
        node: el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + cls,
        rightGapPx: gap,
        scrollableY,
        overflowY: cs.overflowY,
        gutter: cs.scrollbarGutter || 'auto',
        position: cs.position
      });
    }
    if (report.suspects.length >= 40) break;
  }

  console.log('[Backdrop] диагностика полосы', report);
  if (report.suspects.length) console.table(report.suspects);
  return report;
}

/* Runtime поднимаем сразу при импорте модуля — флаг экрана и критикал
   должны работать с первой навигации, а не с первой обложки. */
if (typeof document !== 'undefined' && document.head) ensureGlassStyles();

window.__ONYX_GLASS__ = { diagnose, clearBackdropCache, bakeBackdrop, ensureGlassStyles, BD_CACHE_PREFIX };

export default { bakeBackdrop, playerBackdrop, ensureGlassStyles, clearBackdropCache, diagnose, BD_CACHE_PREFIX };