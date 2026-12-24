// js/components/virtualList.js
/* ============================================================
ONYX · Виртуальный список с ПЕРЕИСПОЛЬЗОВАНИЕМ DOM.
Строки keyed по id: при сдвиге окна создаётся один узел и
удаляется один, остальные живут и меняют только transform.
ФИКС: узел создаётся с index = -1, иначе первое позиционирование
не срабатывало и новые строки оставались в top:0 — стопка в
начале списка.
Содержимое строки пересобирается только когда изменилась ссылка
на объект данных (Store меняет её точечно).
Высота строки измеряется probe-элементом (clamp-токены, плотность).
overscan берётся из тира устройства.
ResizeObserver-колбэк только ВЗВОДИТ rAF: замер и записи уходят в
следующий кадр (нет «ResizeObserver loop completed with
undelivered notifications»). Высота spacer'а и строк пишется
только при реальном изменении (мемо).
scrollToIndex(index, {align}) — единая геометрия прокрутки.

ИЗМЕНЕНО (МЯГКИЙ УХОД): собственная реализация полосы растворения
удалена — правило переехало в ОБЩИЙ components/scrollFade.js, потому
что теперь у него второй потребитель (сетка коллекций скроллится
обычным .view-scroll, без виртуализации). Здесь драйвер создаётся
в режиме auto:false: свой кадровый цикл и свои замеры уже есть,
поэтому хост передаёт УЖЕ прочитанные scrollTop/clientHeight через
fade.sync(...) — второго чтения раскладки не возникает, а владелец
правила один на всё приложение.
Контракт прежний: setItems / update / render / scrollToIndex /
onPaint / rowH / destroy — потребители не меняются.
============================================================ */
import perf from '../utils/perf.js';
import { createScrollFade } from './scrollFade.js';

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
    this.measureRaf = 0;
    this.rowH = this.readRowH();
    this._spacerH = -1;
    this.nodes = new Map();       // key → { el, index, html, item, h }
    this._start = -1; this._end = -1;
    this.onPaint = null;

    /* Мягкий уход: правило общее, кадровый цикл наш (auto:false). */
    this.fade = createScrollFade(this.box, { auto: false });

    this.onPerf = () => {
      this.overscan = overscan != null ? overscan : perf.caps().overscan;
      this.scheduleMeasure();
    };
    window.addEventListener('onyx:perf', this.onPerf);

    this.onScroll = () => {
      if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); });
    };
    this.box.addEventListener('scroll', this.onScroll, { passive: true });

    /* Наблюдатель НЕ трогает раскладку в колбэке — только взводит кадр. */
    this.ro = new ResizeObserver(() => this.scheduleMeasure());
    this.ro.observe(this.box);
  }

  readRowH() {
    if (this.fixedRowH) return this.fixedRowH;
    const h = this.probe.getBoundingClientRect().height;
    return h > 0 ? h : 64;
  }

  /** Замер + перерисовка в следующем кадре (вне доставки ResizeObserver). */
  scheduleMeasure() {
    if (this.measureRaf) return;
    this.measureRaf = requestAnimationFrame(() => {
      this.measureRaf = 0;
      const h = this.readRowH();
      const changed = h !== this.rowH;
      this.rowH = h;
      this.fade.measure();
      if (changed) this.applySpacerH();
      this.render(true);
    });
  }

  applySpacerH() {
    const px = this.items.length * this.rowH;
    if (px === this._spacerH) return;
    this._spacerH = px;
    this.spacer.style.height = px + 'px';
  }

  setItems(items) {
    this.rowH = this.readRowH();
    this.fade.measure();
    this.items = items || [];
    this.applySpacerH();
    this.render(true);
  }

  /* Принудительная пересборка содержимого видимых строк. */
  update() {
    this.nodes.forEach(n => { n.html = null; });
    this.render(true);
  }

  /** Прокрутка к индексу: center (по умолчанию) / start / end. */
  scrollToIndex(index, { align = 'center' } = {}) {
    if (!this.items.length) return 0;
    const i = Math.max(0, Math.min(this.items.length - 1, Number(index) || 0));
    const h = this.box.clientHeight || 0;
    const rowH = this.rowH || 64;
    let top;
    if (align === 'start') top = i * rowH;
    else if (align === 'end') top = i * rowH - h + rowH;
    else top = i * rowH - h / 2 + rowH / 2;
    top = Math.max(0, top);
    try { this.box.scrollTop = top; }
    catch (e) { console.warn('[VList] scrollToIndex', e && e.message); }
    return this.box.scrollTop;
  }

  render(force = false) {
    const ch = this.box.clientHeight;
    const h = ch || 400;
    const top = this.box.scrollTop;
    /* Все чтения кадра — выше; дальше только записи. */
    this.fade.sync(top, ch, force);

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

    const painted = [];
    for (const [key, { it, i }] of wanted) {
      let node = this.nodes.get(key);
      if (!node) {
        const el = document.createElement('div');
        el.style.cssText = 'position:absolute;left:0;right:0;top:0;will-change:transform;';
        el.style.height = this.rowH + 'px';
        // index = -1 → первое позиционирование применится обязательно
        node = { el, index: -1, html: null, item: null, h: this.rowH };
        this.nodes.set(key, node);
        this.win.appendChild(el);
      }
      if (node.h !== this.rowH) {
        node.h = this.rowH;
        node.el.style.height = this.rowH + 'px';
      }
      if (node.html === null || node.item !== it) {
        let html = '';
        try { html = this.renderRow(it, i); } catch (e) { console.error('[VList] renderRow', e); }
        node.el.innerHTML = html;
        node.html = html;
        node.item = it;
        painted.push(it);
      }
      if (node.index !== i || force) {
        node.index = i;
        node.el.style.transform = `translate3d(0,${i * this.rowH}px,0)`;
      }
    }

    if (this.onPaint && painted.length) {
      try { this.onPaint(painted); } catch (e) { console.warn('[VList] onPaint', e); }
    }
  }

  destroy() {
    this.box.removeEventListener('scroll', this.onScroll);
    window.removeEventListener('onyx:perf', this.onPerf);
    this.ro.disconnect();
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.measureRaf) cancelAnimationFrame(this.measureRaf);
    this.raf = 0;
    this.measureRaf = 0;
    this.fade.destroy();
    this.nodes.clear();
    this.win.innerHTML = '';
  }
}

export default VirtualList;