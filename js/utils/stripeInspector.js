// js/utils/stripeInspector.js
/* ============================================================
   ONYX · Stripe Inspector v2 — причинный анализ кромки.

   Что изменилось после первого отчёта:
   · Порядок покраски считается по КЛЮЧУ СТЕКА (цепочка z-index +
     DOM-индекс), а не по одному z-index. Прошлая версия ставила
     родителя (z=45) выше его детей (z=0) и потому назвала виновником
     сам .pv-root — это была ошибка сортировки, а не факт.
   · Новый раздел «Медиа-покрытие»: для каждой картинки фона
     считается, на сколько пикселей она НЕ закрывает свой контейнер
     с каждой стороны, плюс computed width/max-width/transform.
     Именно этот замер ловит клампинг оверскана глобальным
     img{max-width:100%} — реальную причину полосы.
   · Пилюля меряет не только зазор корня, но и непокрытую кромку
     медиа-слоя, поэтому сигналяет даже когда gap=0.
   · Внешние шрифты больше не считаются «не доехавшей сборкой».
   · Эксперимент «Снять max-width» доказывает причину одним кликом.

   Управление:Ctrl+Shift+X, пилюля слева внизу (перетаскивается),
   window.__ONYX_STRIPE__.open() / .measure() / .report()
   ============================================================ */

const PANEL_ID = 'onyx-stripe-panel';
const STYLE_ID = 'onyx-stripe-styles';
const IGNORE = 'data-stripe-ignore';

let panel = null;
let pill = null;
let highlight = null;
let lastReport = null;
let selected = -1;
let provenFix = null;
let watchTimer = 0;
const experiments = [];

/* ---------- утилиты ---------- */

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function selOf(el) {
  if (!el || el.nodeType !== 1) return String(el);
  let s = el.tagName.toLowerCase();
  if (el.id) s += '#' + el.id;
  const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean) : [];
  if (cls.length) s += '.' + cls.slice(0, 4).join('.');
  return s;
}

function pathOf(el) {
  const out = [];
  let n = el;
  while (n && n.nodeType === 1 && out.length < 10) { out.unshift(selOf(n)); n = n.parentElement; }
  return out.join(' › ');
}

function boxOf(el) {
  const r = el.getBoundingClientRect();
  return {
    x: Math.round(r.left), y: Math.round(r.top),
    w: Math.round(r.width), h: Math.round(r.height),
    right: Math.round(r.right), bottom: Math.round(r.bottom)
  };
}

function isIgnored(el) {
  try { return !!(el && el.closest && el.closest('[' + IGNORE + ']')); }
  catch (_) { return false; }
}

function alphaOf(bg) {
  const s = String(bg || '').trim();
  if (!s || s === 'transparent' || s === 'none') return 0;
  const m = s.match(/rgba?\(([^)]+)\)/i);
  if (!m) return 1;
  const parts = m[1].split(',').map(v => v.trim());
  if (parts.length >= 4) return parseFloat(parts[3]) || 0;
  return 1;
}

function scrollbarPx(el) {
  try {
    const cs = getComputedStyle(el);
    const bl = parseFloat(cs.borderLeftWidth) || 0;
    const br = parseFloat(cs.borderRightWidth) || 0;
    return Math.max(0, Math.round(el.offsetWidth - el.clientWidth - bl - br));
  } catch (_) { return 0; }
}

function breaksFixed(cs) {
  const reasons = [];
  if (cs.transform && cs.transform !== 'none') reasons.push('transform: ' + cs.transform);
  if (cs.filter && cs.filter !== 'none') reasons.push('filter: ' + cs.filter);
  if (cs.perspective && cs.perspective !== 'none') reasons.push('perspective: ' + cs.perspective);
  if (cs.backdropFilter && cs.backdropFilter !== 'none') reasons.push('backdrop-filter: ' + cs.backdropFilter);
  if (cs.contain && /paint|layout|strict|content/.test(cs.contain)) reasons.push('contain: ' + cs.contain);
  if (cs.willChange && /transform|filter|perspective|contain/.test(cs.willChange)) reasons.push('will-change: ' + cs.willChange);
  if (cs.contentVisibility && cs.contentVisibility !== 'visible') reasons.push('content-visibility: ' + cs.contentVisibility);
  return reasons;
}

function cbChain(el) {
  const out = [];
  let n = el && el.parentElement;
  while (n && n.nodeType === 1) {
    const cs = getComputedStyle(n);
    const why = breaksFixed(cs);
    if (why.length) out.push({ node: selOf(n), path: pathOf(n), reasons: why, box: boxOf(n) });
    n = n.parentElement;
  }
  return out;
}

function allElements() {
  return Array.from(document.querySelectorAll('body, body *')).filter(el => !isIgnored(el));
}

/* ---------- корректный порядок покраски ---------- */

/* Ключ стека: цепочка [z, domIndex] от корня к элементу.
   Родитель — префикс ключа ребёнка, значит ребёнок красится выше. */
function stackKey(el) {
  const key = [];
  let n = el;
  let guard = 0;
  while (n && n.nodeType === 1 && guard++ < 24) {
    let cs;
    try { cs = getComputedStyle(n); } catch (_) { break; }
    const z = parseInt(cs.zIndex, 10);
    const positioned = cs.position !== 'static';
    const level = (positioned && Number.isFinite(z)) ? z : 0;
    const parent = n.parentElement;
    const idx = parent ? Array.prototype.indexOf.call(parent.children, n) : 0;
    key.unshift([level, idx]);
    n = parent;
  }
  return key;
}

function cmpKey(a, b) {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i][0] !== b[i][0]) return a[i][0] - b[i][0];
    if (a[i][1] !== b[i][1]) return a[i][1] - b[i][1];
  }
  return a.length - b.length;
}

function paints(el, cs, x, y) {
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return false;
  if (cs.visibility === 'hidden' || cs.display === 'none') return false;
  if (parseFloat(cs.opacity) === 0) return false;
  const tag = el.tagName;
  if (tag === 'IMG' || tag === 'CANVAS' || tag === 'VIDEO' || tag === 'IFRAME' || tag === 'SVG') {
    return !(tag === 'IMG' && !el.currentSrc);
  }
  if (alphaOf(cs.backgroundColor) > 0.01) return true;
  if (cs.backgroundImage && cs.backgroundImage !== 'none') return true;
  if (cs.boxShadow && cs.boxShadow !== 'none') return true;
  return false;
}

function paintStackAt(x, y, limit = 8) {
  const out = [];
  for (const el of allElements()) {
    let cs;
    try { cs = getComputedStyle(el); } catch (_) { continue; }
    if (!paints(el, cs, x, y)) continue;
    out.push({
      node: selOf(el),
      path: pathOf(el),
      box: boxOf(el),
      key: stackKey(el),
      background: cs.backgroundColor,
      backgroundImage: cs.backgroundImage === 'none' ? '' : cs.backgroundImage.slice(0, 80),
      opacity: cs.opacity,
      position: cs.position,
      zIndex: cs.zIndex,
      pointerEvents: cs.pointerEvents,
      scrollbarPx: scrollbarPx(el)
    });
  }
  out.sort((a, b) => cmpKey(b.key, a.key));
  return out.slice(0, limit).map(o => {
    const { key, ...rest } = o;
    return rest;
  });
}

function hitStackAt(x, y, deep) {
  let forced = null;
  if (deep) {
    forced = document.createElement('style');
    forced.textContent = '*{pointer-events:auto !important}';
    document.head.appendChild(forced);
  }
  let stack = [];
  try {
    stack = document.elementsFromPoint(x, y)
      .filter(el => !isIgnored(el))
      .slice(0, 8)
      .map(el => {
        const cs = getComputedStyle(el);
        return { node: selOf(el), background: cs.backgroundColor, position: cs.position, z: cs.zIndex, pointerEvents: cs.pointerEvents };
      });
  } catch (e) {
    stack = [{ node: 'ошибка хит-теста: ' + (e && e.message) }];
  }
  if (forced) forced.remove();
  return stack;
}

/* ---------- МЕДИА-ПОКРЫТИЕ: главный замер ---------- */

function mediaCoverage() {
  const out = [];
  const containers = [
    document.querySelector('.pv-bg'),
    document.querySelector('.player-backdrop'),
    document.querySelector('.col-backdrop')
  ].filter(Boolean);

  for (const box of containers) {
    const pr = box.getBoundingClientRect();
    if (pr.width < 2 || pr.height < 2) continue;
    const media = Array.from(box.querySelectorAll('img, canvas, video'));
    for (const el of media) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const visible = parseFloat(cs.opacity) > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
      const gaps = {
        left: Math.round(r.left - pr.left),
        top: Math.round(r.top - pr.top),
        right: Math.round(pr.right - r.right),
        bottom: Math.round(pr.bottom - r.bottom)
      };
      const uncovered = Object.entries(gaps).filter(([, v]) => v > 2);
      out.push({
        node: selOf(el),
        path: pathOf(el),
        container: selOf(box),
        containerBox: boxOf(box),
        box: boxOf(el),
        visible,
        loaded: el.tagName === 'IMG' ? !!(el.currentSrc && el.naturalWidth > 0) : true,
        natural: el.tagName === 'IMG' ? (el.naturalWidth + '×' + el.naturalHeight) : '—',
        opacity: cs.opacity,
        width: cs.width,
        height: cs.height,
        maxWidth: cs.maxWidth,
        maxHeight: cs.maxHeight,
        minWidth: cs.minWidth,
        left: cs.left,
        right: cs.right,
        transform: cs.transform,
        objectFit: cs.objectFit,
        gaps,
        uncovered: uncovered.map(([side, v]) => side + ' ' + v + 'px'),
        clamped: cs.maxWidth !== 'none' && parseFloat(cs.maxWidth) < parseFloat(cs.width)
      });
    }
  }
  return out;
}

/* ---------- здоровье CSS ---------- */

function cssHealth() {
  const sheets = [];
  for (const sh of Array.from(document.styleSheets)) {
    let rules = null, err = null;
    try { rules = sh.cssRules ? sh.cssRules.length : 0; }
    catch (e) { err = String((e && e.name) || e); }
    const owner = sh.ownerNode;
    const href = sh.href || '(inline)';
    const external = /^https?:/i.test(href) && href.indexOf(location.origin) !== 0;
    sheets.push({
      href,
      id: owner && owner.id ? owner.id : '',
      external,
      disabled: !!sh.disabled,
      rules,
      error: err,
      loaded: err ? false : rules !== null
    });
  }
  const target = document.querySelector('.pv-root') || document.querySelector('.player-view');
  let computed = null;
  if (target) {
    const cs = getComputedStyle(target);
    computed = {
      node: selOf(target),
      position: cs.position,
      left: cs.left, right: cs.right, top: cs.top, bottom: cs.bottom,
      width: cs.width, maxWidth: cs.maxWidth, margin: cs.margin,
      transform: cs.transform, overflow: cs.overflow, zIndex: cs.zIndex,
      box: boxOf(target)
    };
  }
  return { sheets, computed };
}

/* ---------- основной замер ---------- */

function targetElement() {
  return document.querySelector('.pv-root')
    || document.querySelector('.player-view')
    || document.getElementById('app')
    || document.body;
}

export function measure() {
  const de = document.documentElement;
  const vw = de.clientWidth;
  const vh = de.clientHeight;
  const target = targetElement();
  const tBox = target ? boxOf(target) : null;
  const gap = tBox ? Math.max(0, vw - tBox.right) : 0;
  const leftGap = tBox ? Math.max(0, tBox.x) : 0;

  const vv = window.visualViewport;
  const viewport = {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    clientWidth: vw,
    clientHeight: vh,
    rootScrollbarPx: window.innerWidth - vw,
    rootOverflowX: de.scrollWidth - vw,
    rootOverflowY: de.scrollHeight - vh,
    devicePixelRatio: window.devicePixelRatio,
    screen: { width: screen.width, height: screen.height },
    visualViewport: vv ? { width: Math.round(vv.width), height: Math.round(vv.height), scale: vv.scale, offsetLeft: Math.round(vv.offsetLeft) } : null,
    htmlBox: boxOf(de),
    bodyBox: boxOf(document.body),
    bodyMargin: getComputedStyle(document.body).margin,
    bodyOverflow: getComputedStyle(document.body).overflow
  };

  const short = [];
  for (const el of allElements()) {
    const r = el.getBoundingClientRect();
    if (r.height < vh * 0.3 || r.width < vw * 0.3) continue;
    let cs;
    try { cs = getComputedStyle(el); } catch (_) { continue; }
    if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) === 0) continue;
    const delta = Math.round(vw - r.right);
    const sb = scrollbarPx(el);
    if (delta >= 3 || sb >= 6) {
      short.push({
        node: selOf(el), path: pathOf(el), box: boxOf(el),
        deltaRight: delta, scrollbarPx: sb,
        position: cs.position, width: cs.width, maxWidth: cs.maxWidth,
        right: cs.right, overflowY: cs.overflowY,
        scrollbarGutter: cs.scrollbarGutter || 'auto',
        background: cs.backgroundColor, zIndex: cs.zIndex,
        breaksFixed: breaksFixed(cs)
      });
    }
  }
  short.sort((a, b) => (b.box.h * b.box.w) - (a.box.h * a.box.w));

  const media = mediaCoverage();
  const mediaWorst = media.reduce((m, x) => {
    if (!x.visible || !x.loaded) return m;
    const worst = Math.max(x.gaps.right, x.gaps.left, x.gaps.top, x.gaps.bottom);
    return worst > m ? worst : m;
  }, 0);

  const probeX = gap > 4 ? Math.round(vw - gap / 2) : vw - 4;
  const probes = [0.12, 0.3, 0.5, 0.7, 0.88].map(f => {
    const y = Math.round(vh * f);
    return {
      x: probeX, y,
      hit: hitStackAt(probeX, y, false),
      hitDeep: hitStackAt(probeX, y, true),
      paint: paintStackAt(probeX, y, 6)
    };
  });

  const chain = target ? cbChain(target) : [];
  const css = cssHealth();

  const verdict = [];
  const brokenMedia = media.filter(m => m.visible && m.loaded && (m.gaps.right > 2 || m.gaps.left > 2));
  for (const m of brokenMedia) {
    verdict.push(
      'Медиа-слой ' + m.node + ' не закрывает ' + m.container + ': ' + m.uncovered.join(', ') +
      '. width=' + m.width + ', max-width=' + m.maxWidth + ', left=' + m.left +
      (m.clamped ? ' — max-width ОБРЕЗАЛ заданную ширину' : '') +
      (m.maxWidth !== 'none' ? ' (глобальный сброс img{max-width}?)' : '') +
      '. Оверскан должен быть симметричным: центрирование + scale, а не процентная ширина с отрицательным left.'
    );
  }
  const noMedia = media.filter(m => m.visible && !m.loaded);
  if (noMedia.length) verdict.push('Видимые, но не загруженные картинки фона: ' + noMedia.map(m => m.node).join(', ') + '.');
  const invisible = media.filter(m => !m.visible);
  if (media.length && invisible.length === media.length) {
    verdict.push('Ни один слой фона не виден (opacity 0) — картинка не получила класс показа, фон рисуют только aurora и scrim.');
  }
  if (viewport.rootScrollbarPx > 0) {
    verdict.push('Корневой скроллбар занимает ' + viewport.rootScrollbarPx + 'px (innerWidth ' + viewport.innerWidth + ' − clientWidth ' + vw + ').');
  }
  if (viewport.rootOverflowX > 0) verdict.push('Горизонтальное переполнение документа: ' + viewport.rootOverflowX + 'px.');
  if (gap > 2) {
    verdict.push('Цель ' + selOf(target) + ' уже вьюпорта на ' + gap + 'px справа.');
    if (chain.length) verdict.push('position:fixed считается от предка ' + chain[0].node + ': ' + chain[0].reasons.join(' / ') + '.');
  } else if (!brokenMedia.length) {
    verdict.push('Кромка закрыта: и корень, и медиа-слои доходят до правого края. Полоса не воспроизводится.');
  }
  const failedLocal = css.sheets.filter(s => !s.loaded && !s.external);
  if (failedLocal.length) verdict.push('Локальные стили не загружены: ' + failedLocal.map(s => s.href).join(', ') + ' → проверь копирование в webDir.');
  const failedExt = css.sheets.filter(s => !s.loaded && s.external);
  if (failedExt.length) verdict.push('Внешние ресурсы недоступны (ожидаемо офлайн): ' + failedExt.map(s => s.href).join(', ') + '. На полосу не влияет.');
  const gutter = short.filter(s => s.scrollbarPx >= 6);
  if (gutter.length) verdict.push('Скроллбар резервирует место у: ' + gutter.map(s => s.node + ' (' + s.scrollbarPx + 'px)').join(', ') + '.');

  lastReport = {
    time: new Date().toISOString(),
    url: location.href,
    ua: navigator.userAgent,
    target: target ? { node: selOf(target), path: pathOf(target), box: tBox, gapRight: gap, gapLeft: leftGap } : null,
    anomalyPx: Math.max(gap, mediaWorst),
    viewport, css, cbChain: chain,
    media,
    shortElements: short.slice(0, 24),
    probes,
    verdict,
    experiments: experiments.map(e => ({ node: selOf(e.el), prop: e.prop, value: e.value }))
  };
  return lastReport;
}

export function reportJSON() {
  return JSON.stringify(lastReport || measure(), null, 2);
}

/* ---------- эксперименты ---------- */

function applyExp(el, prop, value) {
  experiments.push({
    el, prop, value,
    prev: el.style.getPropertyValue(prop),
    prio: el.style.getPropertyPriority(prop)
  });
  el.style.setProperty(prop, value, 'important');
}

function revertAll() {
  for (let i = experiments.length - 1; i >= 0; i--) {
    const e = experiments[i];
    if (e.prev) e.el.style.setProperty(e.prop, e.prev, e.prio);
    else e.el.style.removeProperty(e.prop);
  }
  experiments.length = 0;
  provenFix = null;
}

function findByPath(path) {
  for (const el of allElements()) if (pathOf(el) === path) return el;
  return null;
}

function anomalyNow() {
  const r = measure();
  return r.anomalyPx || 0;
}

function runExperiment(kind, path) {
  const el = findByPath(path);
  if (!el) { console.warn('[Stripe] элемент не найден:', path); return; }
  const before = measure();
  const beforePx = before.anomalyPx || 0;
  const beforeTop = before.probes[2] && before.probes[2].paint[0] ? before.probes[2].paint[0].node : '—';

  let snippet = '';
  const s = selOf(el);
  if (kind === 'unclamp') {
    applyExp(el, 'max-width', 'none');
    applyExp(el, 'max-height', 'none');
    applyExp(el, 'min-width', '100%');
    applyExp(el, 'min-height', '100%');
    snippet = s + ' { max-width: none !important; max-height: none !important; min-width: 100% !important; min-height: 100% !important; }';
  } else if (kind === 'center') {
    applyExp(el, 'left', '50%');
    applyExp(el, 'top', '50%');
    applyExp(el, 'right', 'auto');
    applyExp(el, 'bottom', 'auto');
    applyExp(el, 'width', '100%');
    applyExp(el, 'height', '100%');
    applyExp(el, 'max-width', 'none');
    applyExp(el, 'transform', 'translate(-50%,-50%) scale(1.2)');
    snippet = s + ' { position: absolute; top: 50%; left: 50%; right: auto; bottom: auto;\n  width: 100%; height: 100%; max-width: none !important; min-width: 100% !important;\n  object-fit: cover; transform: translate(-50%,-50%) scale(1.2); }';
  } else if (kind === 'hide') {
    applyExp(el, 'visibility', 'hidden');
    snippet = s + ' { visibility: hidden !important; }';
  } else if (kind === 'bg') {
    applyExp(el, 'background', 'transparent');
    applyExp(el, 'box-shadow', 'none');
    snippet = s + ' { background: transparent !important; box-shadow: none !important; }';
  } else if (kind === 'stretch') {
    applyExp(el, 'position', 'fixed');
    applyExp(el, 'left', '0');
    applyExp(el, 'right', '0');
    applyExp(el, 'width', 'auto');
    applyExp(el, 'max-width', 'none');
    applyExp(el, 'margin', '0');
    snippet = s + ' { position: fixed !important; left: 0 !important; right: 0 !important; width: auto !important; max-width: none !important; margin: 0 !important; }';
  } else if (kind === 'cb') {
    const chain = cbChain(el);
    if (!chain.length) { console.warn('[Stripe] предков, ломающих fixed, не найдено'); return; }
    const anc = findByPath(chain[0].path);
    if (!anc) return;
    ['transform', 'filter', 'backdrop-filter', 'perspective', 'contain', 'will-change']
      .forEach(p => applyExp(anc, p, p === 'will-change' ? 'auto' : 'none'));
    snippet = selOf(anc) + ' { transform: none !important; filter: none !important; backdrop-filter: none !important; perspective: none !important; contain: none !important; will-change: auto !important; }';
  } else if (kind === 'nosb') {
    applyExp(el, 'scrollbar-gutter', 'auto');
    snippet = s + ' { scrollbar-gutter: auto !important; }\n' + s + '::-webkit-scrollbar { width: 0 !important; height: 0 !important; display: none !important; }';
  }

  const afterPx = anomalyNow();
  const after = lastReport;
  const afterTop = after.probes[2] && after.probes[2].paint[0] ? after.probes[2].paint[0].node : '—';
  const changed = afterPx !== beforePx || afterTop !== beforeTop;

  if (changed) provenFix = { kind, node: s, snippet, beforePx, afterPx, beforeTop, afterTop };
  console.log('[Stripe] ' + kind + ' → аномалия ' + beforePx + '→' + afterPx + 'px, верхний слой ' + beforeTop + '→' + afterTop + (changed ? ' ✅ ПРИЧИНА ПОДТВЕРЖДЕНА' : ' (без эффекта)'));
  render();
}

/* ---------- подсветка ---------- */

function showHighlight(path) {
  const el = findByPath(path);
  if (!el) return;
  if (!highlight) {
    highlight = document.createElement('div');
    highlight.setAttribute(IGNORE, '');
    highlight.className = 'si-hl';
    document.body.appendChild(highlight);
  }
  const r = el.getBoundingClientRect();
  highlight.style.left = r.left + 'px';
  highlight.style.top = r.top + 'px';
  highlight.style.width = r.width + 'px';
  highlight.style.height = r.height + 'px';
  highlight.textContent = selOf(el) + ' · ' + Math.round(r.width) + '×' + Math.round(r.height);
}

function hideHighlight() { if (highlight) { highlight.remove(); highlight = null; } }

/* ---------- стили ---------- */

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.setAttribute(IGNORE, '');
  st.textContent = `
:root{
  --si-accent:var(--accent,#39FF14);
  --si-ink:var(--on-accent,#0A0A0B);
  --si-bg:var(--surface-1,#131316);
  --si-bg2:var(--surface-2,#1A1A1F);
  --si-bg3:var(--surface-3,#232329);
  --si-line:var(--border,rgba(255,255,255,.10));
  --si-line2:var(--border-strong,rgba(255,255,255,.18));
  --si-t1:var(--text-1,#F4F4F5);
  --si-t2:var(--text-2,#9B9BA3);
  --si-t3:var(--text-3,#63636B);
  --si-bad:var(--danger,#FF4D5E);
  --si-warn:var(--warning,#FFB020);
  --si-ok:var(--success,#2EE59D);
  --si-info:var(--info,#4DA3FF);
}
.si-pill{position:fixed;left:8px;bottom:78px;z-index:2147483640;
  display:flex;align-items:center;gap:6px;height:28px;padding:0 9px;border-radius:14px;
  background:color-mix(in srgb,var(--si-bg) 88%,transparent);border:1px solid var(--si-line2);color:var(--si-t2);
  font:800 10px/1 var(--font-body,system-ui,sans-serif);letter-spacing:.06em;cursor:grab;
  box-shadow:0 6px 18px -8px rgba(0,0,0,.9);touch-action:none;user-select:none;opacity:.72;transition:opacity .15s}
.si-pill:hover{opacity:1}
.si-pill b{font-variant-numeric:tabular-nums;color:var(--si-ok)}
.si-pill.is-bad{border-color:var(--si-bad);color:var(--si-t1);opacity:1}
.si-pill.is-bad b{color:var(--si-bad)}
.si-panel{position:fixed;right:8px;top:8px;bottom:8px;width:min(440px,94vw);z-index:2147483645;
  display:flex;flex-direction:column;background:var(--si-bg);color:var(--si-t1);
  border:1px solid var(--si-line2);border-radius:16px;overflow:hidden;
  font:400 12px/1.45 var(--font-body,system-ui,sans-serif);
  box-shadow:0 24px 70px -20px rgba(0,0,0,.95)}
.si-head{flex:none;display:flex;align-items:center;gap:9px;padding:11px 12px;border-bottom:1px solid var(--si-line);background:var(--si-bg2)}
.si-head h2{margin:0;font:800 13px/1.2 var(--font-display,var(--font-body));flex:1;min-width:0}
.si-gap{font:800 11px/1 var(--font-body);padding:5px 8px;border-radius:8px;background:var(--si-bg3);color:var(--si-ok);font-variant-numeric:tabular-nums}
.si-gap.is-bad{color:var(--si-bad);background:color-mix(in srgb,var(--si-bad) 16%,transparent)}
.si-x{width:28px;height:28px;border-radius:8px;border:1px solid var(--si-line);background:var(--si-bg3);color:var(--si-t2);cursor:pointer;font-size:14px;line-height:1}
.si-x:hover{color:var(--si-t1)}
.si-tools{flex:none;display:flex;flex-wrap:wrap;gap:6px;padding:9px 12px;border-bottom:1px solid var(--si-line)}
.si-btn{height:30px;padding:0 11px;border-radius:9px;border:1px solid var(--si-line2);background:var(--si-bg2);color:var(--si-t1);
  font:700 11px/1 var(--font-body);cursor:pointer;transition:transform .12s ease,background .12s ease}
.si-btn:hover{background:var(--si-bg3)}
.si-btn:active{transform:scale(.94)}
.si-btn.is-main{background:var(--si-accent);color:var(--si-ink);border-color:transparent}
.si-body{flex:1;min-height:0;overflow-y:auto;padding:10px 12px 16px;
  scrollbar-width:thin;scrollbar-color:var(--si-accent) var(--si-bg2)}
.si-body::-webkit-scrollbar{width:9px}
.si-body::-webkit-scrollbar-track{background:var(--si-bg2);border-radius:9px}
.si-body::-webkit-scrollbar-thumb{background:linear-gradient(180deg,var(--si-accent),var(--si-info));border-radius:9px;border:2px solid transparent;background-clip:padding-box}
.si-body::-webkit-scrollbar-thumb:hover{background:var(--si-accent);background-clip:padding-box}
.si-sec{margin:0 0 12px}
.si-sec>h3{margin:0 0 6px;font:800 10px/1 var(--font-body);letter-spacing:.14em;text-transform:uppercase;color:var(--si-t3)}
.si-verdict{display:flex;flex-direction:column;gap:6px}
.si-v{padding:8px 10px;border-radius:10px;background:var(--si-bg2);border-left:3px solid var(--si-warn);font-size:11.5px;color:var(--si-t1)}
.si-v.is-ok{border-left-color:var(--si-ok)}
.si-kv{display:grid;grid-template-columns:auto 1fr;gap:3px 10px;font-size:11px}
.si-kv dt{color:var(--si-t3);white-space:nowrap}
.si-kv dd{margin:0;color:var(--si-t1);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.si-card{border:1px solid var(--si-line);border-radius:11px;background:var(--si-bg2);margin-bottom:7px;overflow:hidden}
.si-card.is-sel{border-color:var(--si-accent)}
.si-card.is-bad{border-color:color-mix(in srgb,var(--si-bad) 55%,transparent)}
.si-row{display:flex;align-items:center;gap:8px;width:100%;padding:8px 10px;background:none;border:0;color:inherit;text-align:left;cursor:pointer;font:inherit}
.si-row:hover{background:var(--si-bg3)}
.si-name{flex:1;min-width:0;font:700 11.5px/1.3 var(--font-body);overflow-wrap:anywhere}
.si-tag{font:800 10px/1 var(--font-body);padding:4px 6px;border-radius:6px;background:var(--si-bg3);color:var(--si-t2);white-space:nowrap;font-variant-numeric:tabular-nums}
.si-tag.is-bad{background:color-mix(in srgb,var(--si-bad) 18%,transparent);color:var(--si-bad)}
.si-tag.is-ok{background:color-mix(in srgb,var(--si-ok) 16%,transparent);color:var(--si-ok)}
.si-tag.is-info{background:color-mix(in srgb,var(--si-info) 16%,transparent);color:var(--si-info)}
.si-detail{padding:0 10px 9px;font-size:10.5px;color:var(--si-t2)}
.si-exp{display:flex;flex-wrap:wrap;gap:5px;padding:0 10px 10px}
.si-exp button{height:26px;padding:0 9px;border-radius:7px;border:1px solid var(--si-line2);background:var(--si-bg3);color:var(--si-t1);font:700 10px/1 var(--font-body);cursor:pointer}
.si-exp button:hover{border-color:var(--si-accent);color:var(--si-accent)}
.si-pre{margin:0;padding:9px 10px;border-radius:10px;background:var(--si-bg3);border:1px solid var(--si-line);
  font:500 10.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--si-t1);white-space:pre-wrap;overflow-wrap:anywhere;max-height:220px;overflow:auto;
  scrollbar-width:thin;scrollbar-color:var(--si-accent) var(--si-bg2)}
.si-pre::-webkit-scrollbar{width:8px}
.si-pre::-webkit-scrollbar-track{background:var(--si-bg2)}
.si-pre::-webkit-scrollbar-thumb{background:var(--si-accent);border-radius:8px}
.si-note{font-size:10.5px;color:var(--si-t3);margin:4px 0 0}
.si-probe{border:1px solid var(--si-line);border-radius:10px;padding:7px 9px;margin-bottom:6px;background:var(--si-bg2);font-size:10.5px}
.si-probe b{color:var(--si-accent);font-size:11px}
.si-swatch{display:inline-block;width:9px;height:9px;border-radius:3px;border:1px solid var(--si-line2);vertical-align:-1px;margin-right:4px}
.si-hl{position:fixed;z-index:2147483646;pointer-events:none;outline:2px solid var(--si-accent);outline-offset:-2px;
  background:color-mix(in srgb,var(--si-accent) 12%,transparent);
  font:800 10px/1 var(--font-body);color:var(--si-ink);padding:3px;overflow:hidden}
`;
  document.head.appendChild(st);
}

/* ---------- рендер ---------- */

function kv(obj) {
  return '<dl class="si-kv">' + Object.entries(obj)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(typeof v === 'object' ? JSON.stringify(v) : v) + '</dd>')
    .join('') + '</dl>';
}

function render() {
  if (!panel) return;
  const r = lastReport || measure();
  const anomaly = r.anomalyPx || 0;
  const body = panel.querySelector('.si-body');
  const gapEl = panel.querySelector('.si-gap');
  gapEl.textContent = anomaly > 2 ? 'аномалия ' + anomaly + 'px' : 'кромка чиста';
  gapEl.classList.toggle('is-bad', anomaly > 2);

  const mediaCards = r.media.map((m, i) => {
    const bad = m.visible && m.loaded && (m.gaps.right > 2 || m.gaps.left > 2);
    const isSel = selected === 1000 + i;
    return `<div class="si-card${isSel ? ' is-sel' : ''}${bad ? ' is-bad' : ''}">
      <button class="si-row" data-act="pick" data-i="${1000 + i}" type="button">
        <span class="si-name">${esc(m.node)}</span>
        ${!m.loaded ? '<span class="si-tag is-bad">не загружена</span>' : ''}
        ${!m.visible ? '<span class="si-tag">opacity 0</span>' : ''}
        ${m.clamped ? '<span class="si-tag is-bad">max-width режет</span>' : ''}
        ${bad ? `<span class="si-tag is-bad">${esc(m.uncovered.join(', '))}</span>` : (m.visible && m.loaded ? '<span class="si-tag is-ok">покрывает</span>' : '')}
      </button>
      ${isSel ? `<div class="si-detail">${kv({
        контейнер: m.container, 'бокс контейнера': JSON.stringify(m.containerBox), 'бокс медиа': JSON.stringify(m.box),
        natural: m.natural, opacity: m.opacity, width: m.width, height: m.height,
        'max-width': m.maxWidth, 'min-width': m.minWidth, left: m.left, right: m.right,
        transform: m.transform, 'object-fit': m.objectFit, зазоры: JSON.stringify(m.gaps)
      })}</div>
      <div class="si-exp">
        <button data-act="exp" data-kind="unclamp" data-path="${esc(m.path)}" type="button">Снять max-width</button>
        <button data-act="exp" data-kind="center" data-path="${esc(m.path)}" type="button">Центр + scale</button>
        <button data-act="exp" data-kind="hide" data-path="${esc(m.path)}" type="button">Скрыть</button>
      </div>` : ''}
    </div>`;
  }).join('');

  const shorts = r.shortElements.map((s, i) => {
    const isSel = i === selected;
    return `<div class="si-card${isSel ? ' is-sel' : ''}">
      <button class="si-row" data-act="pick" data-i="${i}" type="button">
        <span class="si-name">${esc(s.node)}</span>
        ${s.deltaRight >= 3 ? `<span class="si-tag is-bad">−${s.deltaRight}px</span>` : ''}
        ${s.scrollbarPx >= 6 ? `<span class="si-tag is-info">sb ${s.scrollbarPx}px</span>` : ''}
      </button>
      ${isSel ? `<div class="si-detail">${kv({
        путь: s.path, бокс: JSON.stringify(s.box), position: s.position, width: s.width,
        'max-width': s.maxWidth, right: s.right, 'overflow-y': s.overflowY,
        'scrollbar-gutter': s.scrollbarGutter, фон: s.background, 'z-index': s.zIndex,
        'ломает fixed': s.breaksFixed.join(' / ') || '—'
      })}</div>
      <div class="si-exp">
        <button data-act="exp" data-kind="hide" data-path="${esc(s.path)}" type="button">Скрыть</button>
        <button data-act="exp" data-kind="bg" data-path="${esc(s.path)}" type="button">Обнулить фон</button>
        <button data-act="exp" data-kind="stretch" data-path="${esc(s.path)}" type="button">Растянуть</button>
        <button data-act="exp" data-kind="cb" data-path="${esc(s.path)}" type="button">Снять transform предка</button>
        <button data-act="exp" data-kind="nosb" data-path="${esc(s.path)}" type="button">Убрать скроллбар</button>
      </div>` : ''}
    </div>`;
  }).join('');

  const probes = r.probes.map(p => {
    const top = p.paint[0];
    return `<div class="si-probe">
      <b>(${p.x}, ${p.y})</b><br>
      красит сверху: ${top ? '<span class="si-swatch" style="background:' + esc(top.background) + '"></span>' + esc(top.node) + ' · ' + esc(top.background || top.backgroundImage) : '—'}<br>
      хит-тест: ${p.hit[0] ? esc(p.hit[0].node) : '—'} · глубокий: ${p.hitDeep[0] ? esc(p.hitDeep[0].node) : '—'}
    </div>`;
  }).join('');

  const chain = r.cbChain.length
    ? r.cbChain.map(c => '<div class="si-card"><div class="si-row"><span class="si-name">' + esc(c.node) +
      '</span><span class="si-tag is-bad">fixed сломан</span></div><div class="si-detail">' + esc(c.reasons.join(' / ')) + '</div></div>').join('')
    : '<p class="si-note">Предков, ломающих position:fixed, нет.</p>';

  const sheets = r.css.sheets.map(s =>
    '<div class="si-card"><div class="si-row"><span class="si-name">' + esc(s.href) +
    '</span><span class="si-tag ' + (s.loaded ? 'is-ok' : (s.external ? 'is-info' : 'is-bad')) + '">' +
    (s.loaded ? (s.rules + ' правил') : (s.external ? 'внешний, офлайн' : 'НЕ ЗАГРУЖЕН')) + '</span></div></div>'
  ).join('');

  body.innerHTML = `
    <div class="si-sec"><h3>Выводы по измерениям</h3><div class="si-verdict">${r.verdict.map(v => '<div class="si-v' + (/не воспроизводится|Кромка закрыта/.test(v) ? ' is-ok' : '') + '">' + esc(v) + '</div>').join('')}</div></div>

    ${provenFix ? `<div class="si-sec"><h3>Причина подтверждена экспериментом</h3>
      <div class="si-v is-ok">«${esc(provenFix.kind)}» на ${esc(provenFix.node)}: аномалия ${provenFix.beforePx}→${provenFix.afterPx}px, верхний слой ${esc(provenFix.beforeTop)}→${esc(provenFix.afterTop)}</div>
      <pre class="si-pre">${esc(provenFix.snippet)}</pre>
      <p class="si-note">Готовый фикс — кнопка «Копировать фикс».</p></div>` : ''}

    <div class="si-sec"><h3>Медиа-покрытие фона</h3>${mediaCards || '<p class="si-note">Слои фона не найдены.</p>'}</div>

    <div class="si-sec"><h3>Кто красит правую кромку</h3>${probes}</div>

    <div class="si-sec"><h3>Вьюпорт</h3>${kv({
      innerWidth: r.viewport.innerWidth, clientWidth: r.viewport.clientWidth,
      'скроллбар корня': r.viewport.rootScrollbarPx + 'px',
      'переполнение X': r.viewport.rootOverflowX + 'px',
      DPR: r.viewport.devicePixelRatio, screen: r.viewport.screen.width + '×' + r.viewport.screen.height,
      visualViewport: r.viewport.visualViewport ? JSON.stringify(r.viewport.visualViewport) : '—',
      'body margin': r.viewport.bodyMargin, 'html box': JSON.stringify(r.viewport.htmlBox)
    })}</div>

    <div class="si-sec"><h3>Цель экрана</h3>${r.target ? kv({
      узел: r.target.node, бокс: JSON.stringify(r.target.box),
      'зазор справа': r.target.gapRight + 'px', 'зазор слева': r.target.gapLeft + 'px',
      ...(r.css.computed || {})
    }) : '<p class="si-note">Экран плеера не смонтирован.</p>'}</div>

    <div class="si-sec"><h3>Предки, ломающие position:fixed</h3>${chain}</div>

    <div class="si-sec"><h3>Короткие элементы и скроллбары</h3>${shorts || '<p class="si-note">Все крупные элементы доходят до правого края.</p>'}</div>

    <div class="si-sec"><h3>Загрузка стилей</h3>${sheets}</div>
  `;
}

/* ---------- панель ---------- */

function onPanelClick(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const act = btn.getAttribute('data-act');
  if (act === 'close') { close(); return; }
  if (act === 'rescan') { selected = -1; measure(); render(); return; }
  if (act === 'pick') {
    const i = parseInt(btn.getAttribute('data-i'), 10);
    selected = (selected === i) ? -1 : i;
    if (selected >= 0 && lastReport) {
      const item = selected >= 1000 ? lastReport.media[selected - 1000] : lastReport.shortElements[selected];
      if (item) showHighlight(item.path);
    } else hideHighlight();
    render();
    return;
  }
  if (act === 'exp') { runExperiment(btn.getAttribute('data-kind'), btn.getAttribute('data-path')); return; }
  if (act === 'revert') { revertAll(); hideHighlight(); measure(); render(); return; }
  if (act === 'copy') {
    const txt = reportJSON();
    if (navigator.clipboard) navigator.clipboard.writeText(txt).catch(() => {});
    console.log('[Stripe] отчёт:\n' + txt);
    return;
  }
  if (act === 'copyfix') {
    if (!provenFix) { console.warn('[Stripe] сначала проведи эксперимент, который уберёт аномалию'); return; }
    if (navigator.clipboard) navigator.clipboard.writeText(provenFix.snippet).catch(() => {});
    console.log('[Stripe] фикс:\n' + provenFix.snippet);
    return;
  }
  if (act === 'download') {
    const blob = new Blob([reportJSON()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'onyx-stripe-report.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return;
  }
  if (act === 'highlight') {
    if (highlight) hideHighlight();
    else if (lastReport && lastReport.target) showHighlight(lastReport.target.path);
    return;
  }
}

export function open() {
  ensureStyles();
  if (panel) { measure(); render(); return; }
  panel = document.createElement('aside');
  panel.id = PANEL_ID;
  panel.className = 'si-panel';
  panel.setAttribute(IGNORE, '');
  panel.innerHTML = `
    <div class="si-head">
      <h2>Инспектор кромки</h2>
      <span class="si-gap">—</span>
      <button class="si-x" data-act="close" type="button" aria-label="Закрыть">✕</button>
    </div>
    <div class="si-tools">
      <button class="si-btn is-main" data-act="rescan" type="button">Пересканировать</button>
      <button class="si-btn" data-act="highlight" type="button">Подсветить цель</button>
      <button class="si-btn" data-act="revert" type="button">Сбросить опыты</button>
      <button class="si-btn" data-act="copy" type="button">Копировать отчёт</button>
      <button class="si-btn" data-act="copyfix" type="button">Копировать фикс</button>
      <button class="si-btn" data-act="download" type="button">Скачать JSON</button>
    </div>
    <div class="si-body"></div>`;
  panel.addEventListener('click', onPanelClick);
  document.body.appendChild(panel);
  measure();
  render();
  console.log('[Stripe] инспектор открыт');
}

export function close() {
  if (panel) { panel.removeEventListener('click', onPanelClick); panel.remove(); panel = null; }
  hideHighlight();
}

export function toggle() { if (panel) close(); else open(); }

/* ---------- пилюля ---------- */

function navBottom() {
  const sels = ['.bottom-nav', '[data-nav]', 'nav.tabbar', '.tabbar', '.nav-bar'];
  for (const s of sels) {
    const el = document.querySelector(s);
    if (el && el.getBoundingClientRect().height > 8) {
      return Math.max(0, Math.round(window.innerHeight - el.getBoundingClientRect().top));
    }
  }
  return 0;
}

function updatePill() {
  if (!pill) return;
  const de = document.documentElement;
  const vw = de.clientWidth;
  const t = targetElement();
  const rootGap = t ? Math.max(0, Math.round(vw - t.getBoundingClientRect().right)) : 0;
  let mediaGap = 0;
  const bg = document.querySelector('.pv-bg') || document.querySelector('.player-backdrop');
  if (bg) {
    const pr = bg.getBoundingClientRect();
    for (const img of bg.querySelectorAll('img')) {
      const cs = getComputedStyle(img);
      if (parseFloat(cs.opacity) === 0 || !img.naturalWidth) continue;
      const r = img.getBoundingClientRect();
      mediaGap = Math.max(mediaGap, Math.round(pr.right - r.right), Math.round(r.left - pr.left));
    }
  }
  const worst = Math.max(rootGap, mediaGap);
  pill.classList.toggle('is-bad', worst > 2);
  pill.querySelector('b').textContent = worst > 2 ? worst + 'px' : 'нет';
  if (!pill.dataset.moved) pill.style.bottom = (navBottom() + 8) + 'px';
}

function makeDraggable(el) {
  let sx = 0, sy = 0, ox = 0, oy = 0, dragging = false, moved = false;
  el.addEventListener('pointerdown', e => {
    dragging = true; moved = false;
    sx = e.clientX; sy = e.clientY;
    const r = el.getBoundingClientRect();
    ox = r.left; oy = r.top;
    try { el.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
    el.style.cursor = 'grabbing';
  });
  el.addEventListener('pointermove', e => {
    if (!dragging) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (Math.abs(dx) + Math.abs(dy) > 5) moved = true;
    if (!moved) return;
    el.dataset.moved = '1';
    el.style.left = Math.max(4, Math.min(window.innerWidth - el.offsetWidth - 4, ox + dx)) + 'px';
    el.style.top = Math.max(4, Math.min(window.innerHeight - el.offsetHeight - 4, oy + dy)) + 'px';
    el.style.bottom = 'auto';
    el.style.right = 'auto';
  });
  const up = e => {
    if (!dragging) return;
    dragging = false;
    el.style.cursor = 'grab';
    try { el.releasePointerCapture(e.pointerId); } catch (_) { /* noop */ }
    if (moved) { el.dataset.suppress = '1'; setTimeout(() => { delete el.dataset.suppress; }, 60); }
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
}

function install() {
  if (window.__ONYX_STRIPE__) return;
  ensureStyles();

  pill = document.createElement('button');
  pill.className = 'si-pill';
  pill.type = 'button';
  pill.setAttribute(IGNORE, '');
  pill.innerHTML = 'КРОМКА <b>—</b>';
  pill.addEventListener('click', () => { if (!pill.dataset.suppress) toggle(); });
  document.body.appendChild(pill);
  makeDraggable(pill);

  window.addEventListener('keydown', e => {
    if (e.ctrlKey && e.shiftKey && (e.key === 'X' || e.key === 'x')) { e.preventDefault(); toggle(); }
  });
  window.addEventListener('resize', () => { updatePill(); if (panel) { measure(); render(); } });
  window.addEventListener('onyx:route', () => setTimeout(() => { updatePill(); if (panel) { measure(); render(); } }, 260));
  watchTimer = setInterval(updatePill, 1200);
  updatePill();

  window.__ONYX_STRIPE__ = {
    open, close, toggle, measure,
    report: reportJSON,
    revert: revertAll,
    destroy() {
      close();
      clearInterval(watchTimer);
      if (pill) { pill.remove(); pill = null; }
      revertAll();
      delete window.__ONYX_STRIPE__;
    }
  };
  console.log('[Stripe] инспектор готов:Ctrl+Shift+X');
}

if (typeof document !== 'undefined') {
  if (document.body) install();
  else document.addEventListener('DOMContentLoaded', install, { once: true });
}

export default { open, close, toggle, measure, reportJSON };