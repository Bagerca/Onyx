/* ============================================================
   ONYX · Виртуальный список. Высота строки измеряется реальным
   probe-элементом (работает с clamp-токенами и любой плотностью),
   пересчитывается при ресайзе — без дрейфа позиционирования.
   ============================================================ */
export class VirtualList {
  constructor(container, renderRow, { rowH = null, rowVar = '--row-h', overscan = 6 } = {}) {
    this.box = container; this.renderRow = renderRow; this.items = [];
    this.fixedRowH = rowH; this.rowVar = rowVar;
    this.spacer = document.createElement('div'); this.spacer.className = 'vlist-spacer';
    this.win = document.createElement('div'); this.win.className = 'vlist-window';
    this.probe = document.createElement('div');
    this.probe.className = 'vlist-probe';
    this.probe.style.height = `var(${rowVar})`;
    this.spacer.appendChild(this.probe);
    this.spacer.appendChild(this.win); this.box.appendChild(this.spacer);
    this.overscan = overscan; this.raf = 0; this.start = -1; this.end = -1;
    this.rowH = this.readRowH();
    this.onScroll = () => { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); }); };
    this.box.addEventListener('scroll', this.onScroll, { passive: true });
    this.ro = new ResizeObserver(() => { const h = this.readRowH(); const changed = h !== this.rowH; this.rowH = h; if (changed) this.spacer.style.height = this.items.length * h + 'px'; this.render(true); });
    this.ro.observe(this.box);
  }
  readRowH() {
    if (this.fixedRowH) return this.fixedRowH;
    const h = this.probe.getBoundingClientRect().height;
    return h > 0 ? h : 64;
  }
  setItems(items) {
    this.rowH = this.readRowH(); this.items = items;
    this.spacer.style.height = items.length * this.rowH + 'px';
    this.render(true);
  }
  update() { this.render(true); }
  render(force = false) {
    const h = this.box.clientHeight || 400;
    const start = Math.max(0, Math.floor(this.box.scrollTop / this.rowH) - this.overscan);
    const end = Math.min(this.items.length, Math.ceil((this.box.scrollTop + h) / this.rowH) + this.overscan);
    if (!force && start === this.start && end === this.end) return;
    this.start = start; this.end = end;
    this.win.style.transform = `translate3d(0, ${start * this.rowH}px, 0)`;
    this.win.innerHTML = this.items.slice(start, end).map((it, i) => this.renderRow(it, start + i)).join('');
    if (this.onPaint) this.onPaint(this.items.slice(start, end));
  }
  destroy() { this.box.removeEventListener('scroll', this.onScroll); this.ro.disconnect(); if (this.raf) cancelAnimationFrame(this.raf); }
}
export default VirtualList;