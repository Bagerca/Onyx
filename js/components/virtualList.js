/* ============================================================
ONYX · Виртуальный список с ПЕРЕИСПОЛЬЗОВАНИЕМ DOM.
Раньше каждый кадр скролла пересобирал ~20 строк через innerHTML
(≈300 узлов создавалось и уничтожалось). Теперь строки keyed по id:
при сдвиге на одну строку создаётся один узел и удаляется один,
остальные живут и просто меняют transform.
Высота строки измеряется probe-элементом (clamp-токены, плотность).
overscan берётся из тира устройства.
============================================================ */
import perf from '../utils/perf.js';

function defaultKey(it, i) {
  if (it == null) return String(i);
  if (typeof it === 'object') return String(it.id ?? (it.tr && it.tr.id) ?? i);
  return String(i);
}

export class VirtualList {
  constructor(container, renderRow, { rowH = null, rowVar = '--row-h', overscan = null, keyOf = null } = {}) {
    this.box = container;
    this.renderRow = renderRow;
    this.keyOf = keyOf || defaultKey;
    this.items = [];
    this.fixedRowH = rowH;
    this.rowVar = rowVar;

    this.spacer = document.createElement('div'); this.spacer.className = 'vlist-spacer';
    this.win = document.createElement('div'); this.win.className = 'vlist-window';
    this.probe = document.createElement('div');
    this.probe.className = 'vlist-probe';
    this.probe.style.height = `var(${rowVar})`;
    this.spacer.appendChild(this.probe);
    this.spacer.appendChild(this.win);
    this.box.appendChild(this.spacer);

    this.overscan = overscan != null ? overscan : perf.caps().overscan;
    this.raf = 0;
    this.rowH = this.readRowH();
    this.nodes = new Map();       // key → { el, index, html }
    this.onPaint = null;
    this.onPerf = () => {
      this.overscan = overscan != null ? overscan : perf.caps().overscan;
      this.render(true);
    };
    window.addEventListener('onyx:perf', this.onPerf);

    this.onScroll = () => {
      if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); });
    };
    this.box.addEventListener('scroll', this.onScroll, { passive: true });

    this.ro = new ResizeObserver(() => {
      const h = this.readRowH();
      const changed = h !== this.rowH;
      this.rowH = h;
      if (changed) {
        this.spacer.style.height = this.items.length * h + 'px';
        this.nodes.forEach(n => { n.el.style.height = h + 'px'; });
      }
      this.render(true);
    });
    this.ro.observe(this.box);
  }

  readRowH() {
    if (this.fixedRowH) return this.fixedRowH;
    const h = this.probe.getBoundingClientRect().height;
    return h > 0 ? h : 64;
  }

  setItems(items) {
    this.rowH = this.readRowH();
    this.items = items || [];
    this.spacer.style.height = this.items.length * this.rowH + 'px';
    this.render(true);
  }

  /* Данные изменились (теги/текущий трек) — пересобрать содержимое видимых. */
  update() {
    this.nodes.forEach(n => { n.html = null; });
    this.render(true);
  }

  render(force = false) {
    const h = this.box.clientHeight || 400;
    const top = this.box.scrollTop;
    const start = Math.max(0, Math.floor(top / this.rowH) - this.overscan);
    const end = Math.min(this.items.length, Math.ceil((top + h) / this.rowH) + this.overscan);
    if (!force && start === this._start && end === this._end) return;
    this._start = start; this._end = end;

    const wanted = new Map();
    for (let i = start; i < end; i++) {
      const it = this.items[i];
      wanted.set(this.keyOf(it, i), { it, i });
    }

    // Удаляем ушедшие из окна
    for (const [key, node] of this.nodes) {
      if (!wanted.has(key)) { node.el.remove(); this.nodes.delete(key); }
    }

    const fresh = [];
    for (const [key, { it, i }] of wanted) {
      let node = this.nodes.get(key);
      const y = i * this.rowH;
      if (!node) {
        const el = document.createElement('div');
        el.style.cssText = 'position:absolute;left:0;right:0;top:0;will-change:transform;';
        el.style.height = this.rowH + 'px';
        node = { el, index: i, html: null };
        this.nodes.set(key, node);
        this.win.appendChild(el);
        fresh.push(it);
      }
      if (node.html === null) {
        let html = '';
        try { html = this.renderRow(it, i); } catch (e) { console.error('[VList] renderRow', e); }
        node.el.innerHTML = html;
        node.html = html;
      }
      if (node.index !== i || force) {
        node.index = i;
        node.el.style.transform = `translate3d(0,${y}px,0)`;
      }
    }

    if (this.onPaint && fresh.length) {
      try { this.onPaint(fresh); } catch (e) { console.warn('[VList] onPaint', e); }
    }
  }

  destroy() {
    this.box.removeEventListener('scroll', this.onScroll);
    window.removeEventListener('onyx:perf', this.onPerf);
    this.ro.disconnect();
    if (this.raf) cancelAnimationFrame(this.raf);
    this.nodes.clear();
    this.win.innerHTML = '';
  }
}
export default VirtualList;