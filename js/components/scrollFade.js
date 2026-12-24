// js/components/scrollFade.js
/* ============================================================
ONYX · МЯГКИЙ УХОД КОНТЕНТА ЗА КРОМКУ скролл-контейнера.
Единый владелец правила для ВСЕХ прокручиваемых областей:
виртуальные списки (components/virtualList.js) и обычные
скроллеры с сеткой (коллекции — .view-scroll под переключателем
«Альбомы / Исполнители»). Раньше кромка была жёстким срезом:
карточка или строка, уезжающая под шапку, обрезалась ровно
пополам и читалась как сломанная вёрстка.

ПРИНЦИП:
· маска, а НЕ цветной оверлей: под списком может лежать арт
  альбома/профиля (.col-backdrop) — непрозрачная плашка закрасила
  бы его, маска даёт честную прозрачность на любом фоне;
· полоса ПРОПОРЦИОНАЛЬНА прокрутке: гасим ровно столько, сколько
  контента ушло за кромку (min(ушло, предел)), а не «включили
  шторку по порогу» — палец видит непрерывное движение;
· на нуле прокрутки маска СНЯТА целиком: первая строка/карточка
  полностью плотная, композиторный слой не создаётся;
· предел берётся из CSS-токена --onyx-fade через probe-элемент:
  layout сам разворачивает clamp/calc/--ds в пиксели (парсить
  строку custom property бессмысленно — там токен-поток, не число);
· предел дополнительно ограничен третью высоты бокса, чтобы на
  коротком списке верхний и нижний градиенты не схлопывались;
· все чтения кадра идут до всех записей, значения мемоизированы
  по целому пикселю — forced layout и лишние стили не появляются;
· ResizeObserver только ВЗВОДИТ rAF (замер и запись в следующем
  кадре) — не порождает «ResizeObserver loop completed with
  undelivered notifications».

ДВА РЕЖИМА:
· auto:true  — самостоятельный драйвер (scroll/resize/density/perf
  + свой ResizeObserver). Для обычных скроллеров;
· auto:false — хост уже имеет свой кадровый цикл и свои замеры
  (VirtualList): он зовёт measure() и sync(top, clientHeight),
  передавая УЖЕ прочитанные значения. Повторного чтения раскладки
  нет, правило при этом остаётся в одном месте.

Контракт: createScrollFade(el, {auto}) → { measure, sync, refresh, destroy }.
destroy() обязателен в cleanup вьюхи/списка.
============================================================ */

/* Запас, если токен не измерился (лист ещё не доехал). */
const FALLBACK_LIMIT = 24;

const NOOP = { measure() {}, sync() {}, refresh() {}, destroy() {} };

/**
 * @param {HTMLElement} el   прокручиваемый контейнер
 * @param {{auto?:boolean}} [o] auto=false — драйвер ведёт хост
 */
export function createScrollFade(el, { auto = true } = {}) {
  if (!el || el.nodeType !== 1) {
    console.warn('[ScrollFade] контейнер не передан — мягкий уход не подключён');
    return NOOP;
  }

  let alive = true;
  let raf = 0, mraf = 0;
  let limit = 0;
  let lastT = -1, lastB = -1;

  /* Probe: невидимый абсолютный элемент нулевой ширины. В поток
     не встаёт (высоту скролла не увеличивает), но layout резолвит
     var(--onyx-fade) в реальные пиксели. */
  const probe = document.createElement('i');
  probe.className = 'onyx-fade-probe';
  probe.setAttribute('aria-hidden', 'true');
  el.appendChild(probe);
  el.classList.add('onyx-fade');

  function measure() {
    if (!alive) return;
    let h = 0;
    try { h = probe.getBoundingClientRect().height; }
    catch (e) { h = 0; }
    limit = h > 0 ? h : FALLBACK_LIMIT;
  }

  /** Запись полосы. force — после смены плотности/размера. */
  function paint(top, ch, force = false) {
    if (!alive) return;
    const cap = ch > 0 ? Math.min(limit, Math.floor(ch / 3)) : 0;
    let t = 0, b = 0;
    if (cap > 0) {
      const rest = Math.max(0, el.scrollHeight - ch - top);
      t = Math.round(Math.min(Math.max(0, top), cap));
      b = Math.round(Math.min(rest, cap));
    }
    if (!force && t === lastT && b === lastB) return;
    lastT = t; lastB = b;
    const on = t > 0 || b > 0;
    el.classList.toggle('is-faded', on);
    if (on) {
      el.style.setProperty('--onyx-fade-t', t + 'px');
      el.style.setProperty('--onyx-fade-b', b + 'px');
    } else {
      el.style.removeProperty('--onyx-fade-t');
      el.style.removeProperty('--onyx-fade-b');
    }
  }

  /** Хост передаёт уже прочитанные значения (без второго reflow). */
  const sync = (top, ch, force = false) => paint(top, ch, force);
  /** Самостоятельный замер + запись. */
  const refresh = (force = false) => paint(el.scrollTop, el.clientHeight, force);

  function teardown() {
    el.classList.remove('is-faded', 'onyx-fade');
    el.style.removeProperty('--onyx-fade-t');
    el.style.removeProperty('--onyx-fade-b');
    try { probe.remove(); } catch (_) { /* noop */ }
    lastT = -1; lastB = -1;
  }

  measure();

  /* Режим хоста: слушателей нет, кадровый цикл принадлежит хосту. */
  if (!auto) {
    refresh(true);
    return {
      measure,
      sync,
      refresh,
      destroy() {
        if (!alive) return;
        alive = false;
        teardown();
      },
    };
  }

  const onScroll = () => {
    if (!alive || raf) return;
    raf = requestAnimationFrame(() => { raf = 0; refresh(); });
  };
  /* Наблюдатель и resize только взводят кадр — раскладку не трогаем
     в момент доставки наблюдений. */
  const scheduleMeasure = () => {
    if (!alive || mraf) return;
    mraf = requestAnimationFrame(() => { mraf = 0; measure(); refresh(true); });
  };

  el.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', scheduleMeasure);
  window.addEventListener('onyx:density', scheduleMeasure);
  window.addEventListener('onyx:perf', scheduleMeasure);

  let ro = null;
  try {
    if ('ResizeObserver' in window) { ro = new ResizeObserver(scheduleMeasure); ro.observe(el); }
  } catch (e) { console.warn('[ScrollFade] observer:', e && e.message); }

  refresh(true);

  return {
    measure,
    sync,
    refresh,
    destroy() {
      if (!alive) return;
      alive = false;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (mraf) { cancelAnimationFrame(mraf); mraf = 0; }
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', scheduleMeasure);
      window.removeEventListener('onyx:density', scheduleMeasure);
      window.removeEventListener('onyx:perf', scheduleMeasure);
      if (ro) { try { ro.disconnect(); } catch (_) { /* noop */ } ro = null; }
      teardown();
    },
  };
}

export default { createScrollFade };