// js/views/player/queueSheet.js
/* ============================================================
ONYX · Очередь воспроизведения — ТОЛЬКО ручные добавления.
Это НЕ содержимое папки и не история запуска: в списке лежит
ровно то, что пользователь добавил сам («В очередь», массовый
выбор, правки здесь). Заигравшие треки потребляются плеером и
уходят из списка; текущий трек подсвечен, только если он ещё
стоит в очереди (repeat=all не потребляет).
Что умеет экран:
· тап по строке — играть сейчас; ⋯ — играть/выше/ниже/убрать;
· ручка слева — перетаскивание пальцем или мышью (работает и с
виртуализацией: цель считается по индексу строки), плюс
клавиатура ↑/↓ на ручке;
· «Добавить треки» — закрывает шторку, включает режим массового
выбора (services/queueSelection.js) и уводит в библиотеку:
полые квадраты в строках, панель «Добавить в очередь»;
· «Очистить» очищает очередь ЦЕЛИКОМ (воспроизведение текущего
трека не прерывается); удаление и очистка дают Undo;
· футер показывает, что заиграет следующим: следующий из
очереди, иначе продолжение из источника (библиотека / альбом /
артист / список экрана).
ИНСТРУКЦИЯ СВЕРХУ УДАЛЕНА намеренно: пустое состояние и кнопка
«Добавить треки» объясняют сценарий без常驻 подсказки.
ИЗМЕНЕНО (ФИКС «ResizeObserver loop completed with undelivered
notifications» при открытии шторки). Список был flex:1 внутри
шторки с max-height, то есть высоту задал ЕГО КОНТЕНТ:
VirtualList писал высоту spacer'а → менялась высота диалога →
менялась высота списка → наблюдатель срабатывал снова, и браузер
не успевал доставить наблюдения в том же кадре. Теперь список
получает ОПРЕДЕЛЁННУЮ высоту (px, считается один раз по числу
строк и вьюпорту, вне ResizeObserver): контент больше не влияет
на размер бокса, петля обратной связи разорвана. Короткая
очередь = компактная шторка, длинная = потолок 46dvh со скроллом.
Пересчёт — по resize окна (rAF), не по наблюдателю.
Дополнительно: перерисовка окна мемоизирована сигнатурой
(ids + currentId + playing) — тики позиции и лишние уведомления
Store больше не пересобирают DOM шторки.
Разметка строк — общие части trackCard (cover/meta/dur/eq),
поведение списка — VirtualList + собственные pointer-жесты,
пустое состояние — components/emptyState.
============================================================ */
import store from '../../store.js';
import router from '../../router.js';
import player from '../../components/player.js';
import queueSelection from '../../services/queueSelection.js';
import VirtualList from '../../components/virtualList.js';
import { createCoverLoader } from '../../components/coverLoader.js';
import { coverHtml, metaHtml, durHtml, eqHtml } from '../../components/trackCard.js';
import { renderEmpty } from '../../components/emptyState.js';
import { sheetMenu, toast } from '../../components/modal.js';
import { icon } from '../../utils/icons.js';
import { esc, clamp, cssEscape } from '../../utils/helpers.js';
import { creditsHtml, creditsText } from '../../utils/credits.js';
import { t } from '../../utils/strings.js';

const EDGE_PX = 44;        // зона автопрокрутки у краёв списка
const EDGE_STEP = 12;
const LIST_VH = 0.46;      // потолок высоты списка (доля вьюпорта)
const LIST_MIN = 132;      // минимум: две строки не обрезаются
const LIST_PAD = 16;       // вертикальные отступы .pv-qlist

export function openQueueSheet({ tracks = [], currentId = null, onPick = null, onClear = null } = {}) {
  const dlg = document.createElement('dialog');
  dlg.className = 'pv-sheet';
  dlg.setAttribute('aria-label', t('player.queue'));
  dlg.innerHTML = `
<div class="pv-sheet-in">
<header class="pv-sheet-head">
<h2>${esc(t('player.queue'))}</h2>
<span class="pv-sheet-count" data-count>0</span>
<button class="pv-icon-btn" data-close type="button" aria-label="${esc(t('common.close'))}">${icon('close')}</button>
</header>
<div class="pv-qlist" data-list><i class="pv-qdrop" data-drop aria-hidden="true"></i></div>
<div class="pv-qempty hidden" data-empty></div>
<footer class="pv-sheet-foot">
<div class="pv-qnext" data-next></div>
<button class="pv-sheet-add" data-add type="button">${icon('plus')}<span>${esc(t('queue.pick.add'))}</span></button>
<button class="pv-sheet-clear" data-clear type="button">${esc(t('queue.clear'))}</button>
</footer>
</div>`;
  document.body.appendChild(dlg);

  const listEl = dlg.querySelector('[data-list]');
  const dropEl = dlg.querySelector('[data-drop]');
  const emptyEl = dlg.querySelector('[data-empty]');
  const countEl = dlg.querySelector('[data-count]');
  const nextEl = dlg.querySelector('[data-next]');
  const addBtn = dlg.querySelector('[data-add]');
  const clearBtn = dlg.querySelector('[data-clear]');

  let alive = true;
  let items = [];
  let lastSig = '';
  let sizeRaf = 0;

  const covers = createCoverLoader({
    onPaint: (tr, url) => {
      const el = listEl.querySelector(`[data-qid="${cssEscape(tr.id)}"] [data-cover]`);
      if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
    },
  });

  function rowHtml(tr, i) {
    const p = store.get().player;
    const cur = tr.id === p.currentId;
    return `<div class="pv-qrow${cur ? ' is-current' : ''}" data-qid="${esc(tr.id)}" data-qidx="${i}" role="button" tabindex="0" aria-label="${esc(tr.title || tr.name || '')}">
<button class="pv-qhandle" data-qhandle type="button" aria-label="${esc(t('queue.drag'))}" title="${esc(t('queue.drag'))}">${icon('queue')}</button>
${coverHtml(tr, covers.urlFor(tr))}
${metaHtml({ title: tr.title || tr.name || '', sub: creditsHtml(tr), subTitle: creditsText(tr) })}
${cur ? eqHtml(p.playing) : `<span class="pv-qnum">${i + 1}</span>`}
${durHtml(tr.duration || 0)}
<button class="pv-qmore icon-btn" data-qmore type="button" aria-label="${esc(t('menu.details'))}">${icon('more')}</button>
</div>`;
  }

  const vlist = new VirtualList(listEl, rowHtml, { keyOf: tr => tr.id });
  vlist.onPaint = painted => covers.load(painted);

  /* ---------- ОПРЕДЕЛЁННАЯ высота списка ----------
  Считается по числу строк и вьюпорту, НЕ по наблюдателю:
  контент не задаёт размер бокса → петля ResizeObserver невозможна. */
  function sizeList() {
    if (!alive) return;
    if (!items.length) { listEl.style.removeProperty('height'); return; }
    const rowH = vlist.rowH || 64;
    const cap = Math.max(LIST_MIN, Math.round(window.innerHeight * LIST_VH));
    const want = clamp(items.length * rowH + LIST_PAD, LIST_MIN, cap);
    listEl.style.height = want + 'px';
  }
  const scheduleSize = () => {
    if (sizeRaf) return;
    sizeRaf = requestAnimationFrame(() => { sizeRaf = 0; sizeList(); });
  };
  window.addEventListener('resize', scheduleSize);
  window.addEventListener('onyx:density', scheduleSize);

  /* ---------- отрисовка состояния ---------- */
  function render() {
    if (!alive) return;
    const p = store.get().player;
    items = (p.queue || []).map(id => store.findTrack(id)).filter(Boolean);
    const empty = items.length === 0;
    countEl.textContent = String(items.length);
    listEl.classList.toggle('hidden', empty);
    emptyEl.classList.toggle('hidden', !empty);
    clearBtn.disabled = items.length === 0;

    if (empty) {
      listEl.style.removeProperty('height');
      renderEmpty(emptyEl, {
        icon: 'queue',
        title: t('queue.empty.title'),
        text: t('queue.empty.text'),
        artCls: 'pv-qempty-art',
        titleCls: 'pv-qempty-title',
        textCls: 'pv-qempty-text',
      });
      vlist.setItems([]);
      lastSig = '';
    } else {
      /* Мемо: пересобираем окно только при реальной смене входа. */
      const sig = items.map(tr => tr.id).join(',') + '|' + (p.currentId || '') + '|' + (p.playing ? 1 : 0);
      if (sig !== lastSig) {
        lastSig = sig;
        vlist.setItems(items);
        vlist.update();
        covers.load(items.slice(0, 40));
      }
      sizeList();
    }

    const cont = player.queueContinuation();
    if (cont) {
      /* Следующий из очереди — просто «Очередь»; из источника — «из «…»». */
      const fromQueue = cont.label === t('player.queue');
      const suffix = fromQueue ? esc(cont.label) : esc(t('queue.from', { name: cont.label }));
      nextEl.innerHTML = `${icon('next')}<span><b>${esc(t('queue.next'))}</b> ${esc(cont.track.title || cont.track.name)} · ${suffix}</span>`;
      nextEl.classList.remove('is-none');
    } else {
      nextEl.innerHTML = `${icon('info')}<span>${esc(t('queue.nextNone'))}</span>`;
      nextEl.classList.add('is-none');
    }
  }

  /* ---------- действия ---------- */
  function playRow(id) {
    if (!id) return;
    try {
      if (typeof onPick === 'function') onPick(id);
      else player.playTrack(id, { autoplay: true });
    } catch (e) { console.warn('[Queue] play', e && e.message); }
  }

  function removeRow(id) {
    const snap = player.queueSnapshot();
    if (!player.removeFromQueue(id)) return;
    lastSig = '';
    render();
    toast(t('queue.removed'), 'info', 6000, {
      label: t('toast.undo'),
      onClick: () => { player.restoreQueue(snap); lastSig = ''; render(); },
    });
  }

  function move(from, to) {
    if (!player.moveInQueue(from, to)) return;
    lastSig = '';
    render();
  }

  function openRowMenu(i) {
    const tr = items[i];
    if (!tr) return;
    sheetMenu({
      title: tr.title || tr.name,
      items: [
        { icon: 'play', label: t('queue.playNow'), onClick: () => playRow(tr.id) },
        { icon: 'arrowUp', label: t('queue.up'), onClick: () => move(i, Math.max(0, i - 1)) },
        { icon: 'arrowDown', label: t('queue.down'), onClick: () => move(i, Math.min(items.length - 1, i + 1)) },
        { icon: 'close', label: t('queue.remove'), danger: true, onClick: () => removeRow(tr.id) },
      ],
    });
  }

  const onListClick = e => {
    const more = e.target.closest('[data-qmore]');
    if (more) {
      e.stopPropagation();
      const row = more.closest('[data-qid]');
      if (row) openRowMenu(Number(row.dataset.qidx));
      return;
    }
    if (e.target.closest('[data-qhandle]')) return;
    const row = e.target.closest('[data-qid]');
    if (row) playRow(row.dataset.qid);
  };

  const onListKey = e => {
    const handle = e.target.closest('[data-qhandle]');
    if (handle && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const row = handle.closest('[data-qid]');
      const i = Number(row.dataset.qidx);
      const to = clamp(e.key === 'ArrowUp' ? i - 1 : i + 1, 0, items.length - 1);
      move(i, to);
      requestAnimationFrame(() => {
        const again = listEl.querySelector(`[data-qidx="${to}"] [data-qhandle]`);
        if (again) again.focus();
      });
      return;
    }
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('button')) return;
    const row = e.target.closest('[data-qid]');
    if (row) { e.preventDefault(); playRow(row.dataset.qid); }
  };

  /* ---------- перетаскивание (pointer, работает с виртуализацией) ---------- */
  let drag = null;
  const indexOfY = clientY => {
    const r = listEl.getBoundingClientRect();
    const rowH = vlist.rowH || 64;
    const y = listEl.scrollTop + (clientY - r.top);
    return clamp(Math.floor(y / rowH), 0, Math.max(0, items.length - 1));
  };
  const placeDrop = i => {
    const rowH = vlist.rowH || 64;
    dropEl.style.transform = `translate3d(0, ${i * rowH - listEl.scrollTop}px, 0)`;
  };

  const onDown = e => {
    const handle = e.target.closest('[data-qhandle]');
    if (!handle || items.length < 2) return;
    const row = handle.closest('[data-qid]');
    if (!row) return;
    e.preventDefault();
    drag = { id: e.pointerId, from: Number(row.dataset.qidx), to: Number(row.dataset.qidx), handle };
    listEl.classList.add('is-reordering');
    dropEl.classList.add('is-on');
    try { handle.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
    placeDrop(drag.to);
  };

  const onMove = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const r = listEl.getBoundingClientRect();
    if (e.clientY < r.top + EDGE_PX) listEl.scrollTop -= EDGE_STEP;
    else if (e.clientY > r.bottom - EDGE_PX) listEl.scrollTop += EDGE_STEP;
    drag.to = indexOfY(e.clientY);
    placeDrop(drag.to);
  };

  const endDrag = e => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    const { from, to, handle } = drag;
    drag = null;
    listEl.classList.remove('is-reordering');
    dropEl.classList.remove('is-on');
    try { handle.releasePointerCapture(e.pointerId); } catch (_) { /* noop */ }
    if (from !== to) move(from, to);
  };

  const onScrollDrop = () => { if (drag) placeDrop(drag.to); };

  listEl.addEventListener('pointerdown', onDown);
  listEl.addEventListener('pointermove', onMove);
  listEl.addEventListener('pointerup', endDrag);
  listEl.addEventListener('pointercancel', endDrag);
  listEl.addEventListener('click', onListClick);
  listEl.addEventListener('keydown', onListKey);
  listEl.addEventListener('scroll', onScrollDrop, { passive: true });

  /* ---------- футер и закрытие ---------- */
  const doClear = () => {
    const snap = player.queueSnapshot();
    if (typeof onClear === 'function') onClear();
    else player.clearQueue();
    lastSig = '';
    render();
    toast(t('queue.cleared'), 'info', 6000, {
      label: t('toast.undo'),
      onClick: () => { player.restoreQueue(snap); lastSig = ''; render(); },
    });
  };
  clearBtn.addEventListener('click', doClear);

  /* ---------- массовый выбор: шторка → библиотека с квадратами ---------- */
  const onAdd = () => {
    if (!alive) return;
    try {
      close();
      queueSelection.start();
      router.navigate('/library');
      console.log('[Queue] режим массового выбора открыт из шторки');
    } catch (e) {
      console.warn('[Queue] режим выбора не открылся:', e && e.message);
    }
  };
  addBtn.addEventListener('click', onAdd);

  const close = () => {
    if (!alive) return;
    alive = false;
    if (sizeRaf) { cancelAnimationFrame(sizeRaf); sizeRaf = 0; }
    un();
    covers.destroy();
    vlist.destroy();
    window.removeEventListener('resize', scheduleSize);
    window.removeEventListener('onyx:density', scheduleSize);
    listEl.removeEventListener('pointerdown', onDown);
    listEl.removeEventListener('pointermove', onMove);
    listEl.removeEventListener('pointerup', endDrag);
    listEl.removeEventListener('pointercancel', endDrag);
    listEl.removeEventListener('click', onListClick);
    listEl.removeEventListener('keydown', onListKey);
    listEl.removeEventListener('scroll', onScrollDrop);
    addBtn.removeEventListener('click', onAdd);
    clearBtn.removeEventListener('click', doClear);
    try { if (dlg.open) dlg.close(); } catch (_) { /* noop */ }
    dlg.remove();
  };

  dlg.querySelector('[data-close]').addEventListener('click', close);
  dlg.addEventListener('click', e => { if (e.target === dlg) close(); });
  dlg.addEventListener('cancel', close);
  dlg.addEventListener('close', () => { if (alive) close(); });

  const un = store.subscribe(['player', 'library'], render,
    s => [s.player.queue, s.player.currentId, s.player.playing, s.library.tracks]);

  render();

  /* Текущий трек — в центр видимой области (если он ещё в очереди). */
  const cur = store.get().player.currentId;
  const idx = items.findIndex(tr => tr.id === (currentId || cur));
  if (idx >= 0) requestAnimationFrame(() => { if (alive) { try { vlist.scrollToIndex(idx); } catch (_) { /* noop */ } } });

  try { dlg.showModal(); }
  catch (e) { console.warn('[Queue] showModal', e && e.message); dlg.setAttribute('open', ''); }

  /* Высота считается ПОСЛЕ showModal: до него клиентские размеры нулевые. */
  scheduleSize();
  console.log('[Queue] шторка открыта:', items.length, 'треков');
  return { close, el: dlg };
}

export default { openQueueSheet };