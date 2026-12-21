// js/utils/backdrop/diagnose.js
/* ============================================================
ONYX · QA остаточной полосы: window.__ONYX_GLASS__.diagnose().
Выделено из utils/backdrop.js. Чистая инспекция DOM: ничего не
пишет и не чинит, только собирает факты.
· viewport/root: реальная ширина, зарезервированный скроллбар,
  переполнение по осям, margin/padding body, флаг экрана,
  наличие критикала и glass-листа;
· media: каждый <img> фоновых слоёв (.pv-bg / .col-backdrop) —
  видимость, загруженность, натуральные размеры, transform,
  зазоры по четырём сторонам и не обрезал ли max-width ширину;
· suspects: широкие узлы, не доходящие до правого края, либо
  скроллящиеся по вертикали (потенциальный gutter);
· verdict: человекочитаемый вывод.
============================================================ */

function mediaCoverage() {
  const out = [];
  const boxes = [
    document.querySelector('.pv-bg'),
    document.querySelector('.col-backdrop')
  ].filter(Boolean);

  for (const box of boxes) {
    const pr = box.getBoundingClientRect();
    if (pr.width < 2 || pr.height < 2) continue;
    for (const el of box.querySelectorAll('img')) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const gaps = {
        left: Math.round(r.left - pr.left),
        top: Math.round(r.top - pr.top),
        right: Math.round(pr.right - r.right),
        bottom: Math.round(pr.bottom - r.bottom)
      };
      out.push({
        node: el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).join('.') : ''),
        container: typeof box.className === 'string' ? box.className : '',
        visible: parseFloat(cs.opacity) > 0 && cs.visibility !== 'hidden' && cs.display !== 'none',
        loaded: !!(el.currentSrc && el.naturalWidth > 0),
        natural: el.naturalWidth + '×' + el.naturalHeight,
        opacity: cs.opacity,
        width: cs.width,
        maxWidth: cs.maxWidth,
        transform: cs.transform,
        gaps,
        uncovered: Object.entries(gaps).filter(([, v]) => v > 2).map(([s, v]) => s + ' ' + v + 'px'),
        clamped: cs.maxWidth !== 'none' && parseFloat(cs.maxWidth) < parseFloat(cs.width)
      });
    }
  }
  return out;
}

/** Реальная диагностика: window.__ONYX_GLASS__.diagnose() */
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
    media: mediaCoverage(),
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

  const broken = report.media.filter(m => m.visible && m.loaded && m.uncovered.length);
  report.verdict = broken.length
    ? broken.map(m => 'Медиа ' + m.node + ' не закрывает ' + m.container + ': ' + m.uncovered.join(', ') +
        (m.clamped ? ' — max-width обрезал заданную ширину' : ''))
    : ['Кромка закрыта: корень и видимые медиа-слои доходят до краёв.'];

  console.log('[Backdrop] диагностика полосы', report);
  if (report.media.length) console.table(report.media);
  if (report.suspects.length) console.table(report.suspects);
  return report;
}

export default { diagnose };