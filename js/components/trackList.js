// js/components/trackList.js
/* ============================================================
ONYX · Контроллер списка треков — единая поведенческая обвязка.
Раньше в каждой вьюхе заново писались: делегирование клика
(меню/строка), Enter/Space → click, подсветка is-current,
вставка/удаление eq и is-paused, само-лечение битых обложек.
Теперь один модуль:
· делегирование: moreSel → onMore, строка → onActivate;
· клавиатура: Enter/Space по строке = клик, НО если фокус на
интерактивном потомке (кнопка «⋯», «Исправить», ссылка, поле) —
событие отдаётся ему: иначе Enter по кнопке меню играл трек;
· playing-синк двух режимов:
inline — eq вставляется перед beforeSel (библиотека),
slot   — номер↔eq внутри slotSel (деталь коллекции);
· error у <img> в capture-фазе → onCoverError(id) (true = снять img);
· подписка на Store с селектором — только currentId/playing.
Разметку даёт trackCard, данные — Store, конвейер обложек —
coverLoader. Контроллер не знает ни про один из них напрямую.
ИЗМЕНЕНО (АНТИ-ПРОМАХ ПО КНОПКЕ). Крупная тач-цель решает промах
геометрически (css: --row-ctl + вылет хит-зоны), но оставался
жестовый сценарий: палец опустился НА «⋯», чуть съехал и отпустил
рядом — браузер шлёт click ближайшему общему предку, то есть
СТРОКЕ, и трек запускался вместо меню. Теперь запоминаем, где
начался жест: если pointerdown был по контролу, а click пришёл
строке — активацию гасим. Флаг сбрасывается на каждом новом
pointerdown, на pointercancel и после обработки click, поэтому
обычный тап по строке и Enter с клавиатуры работают как раньше.
НОВОЕ (МАССОВЫЙ ВЫБОР В ОЧЕРЕДЬ): опция pick = {isActive, has,
onToggle}. Пока режим активен, тап по строке (и по квадрату, и
Enter/Space) ПЕРЕКЛЮЧАЕТ ОТМЕТКУ вместо запуска трека; меню «⋯»
продолжает работать. Визуал отметки перерисовывается тем же
билдером trackCard.pickHtml (единый источник разметки квадрата),
класс .is-picked и aria-pressed живут на строке. Без pick
поведение дословно прежнее.
============================================================ */
import store from '../store.js';
import { esc } from '../utils/helpers.js';
import { eqHtml, pickHtml } from './trackCard.js';

const INTERACTIVE = 'button, a, input, select, textarea, [contenteditable="true"]';

export function createTrackList(listEl, {
  rowSel = '.track-row',
  idAttr = 'data-id',
  moreSel = '[data-more]',
  coverSel = '[data-cover]',
  onActivate = null,
  onMore = null,
  onCoverError = null,
  playing = null,          // { mode:'inline'|'slot', beforeSel, slotSel, numberOf }
  pick = null,             // { isActive(), has(id), onToggle(id) } — режим выбора
} = {}) {
  let alive = true;
  let lastCur = null, lastPlaying = null;
  /* Жест начался по контролу строки («⋯», «Исправить», ручка). */
  let downOnControl = false;

  const idOf = row => (row ? row.getAttribute(idAttr) : null);
  const controlOf = e => (moreSel ? e.target.closest(moreSel) : null);
  const pickActive = () => !!(pick && typeof pick.isActive === 'function' && pick.isActive());

  /* ---------- playing-синк ---------- */
  function paintInline(row, cur, p) {
    let eq = row.querySelector('.eq');
    if (cur) {
      if (!eq) {
        const tmp = document.createElement('span');
        tmp.innerHTML = eqHtml(p.playing);
        eq = tmp.firstChild;
        const before = playing.beforeSel ? row.querySelector(playing.beforeSel) : null;
        if (before) row.insertBefore(eq, before); else row.appendChild(eq);
      }
      eq.classList.toggle('is-paused', !p.playing);
    } else if (eq) eq.remove();
  }

  function paintSlot(row, cur, p) {
    const slot = row.querySelector(playing.slotSel || '[data-num]');
    if (!slot) return;
    const want = cur ? 'eq' : 'num';
    if (slot.dataset.mode !== want) {
      slot.dataset.mode = want;
      slot.innerHTML = cur ? eqHtml(p.playing) : esc(playing.numberOf ? playing.numberOf(row) : '');
    } else if (cur) {
      const eq = slot.querySelector('.eq');
      if (eq) eq.classList.toggle('is-paused', !p.playing);
    }
  }

  /* ---------- отметка выбора (без пересборки строки) ---------- */
  function paintPick(row, on) {
    const flag = !!on;
    row.classList.toggle('is-picked', flag);
    row.setAttribute('aria-pressed', String(flag));
    const box = row.querySelector('[data-pick]');
    if (box) box.outerHTML = pickHtml({ selected: flag });
  }

  /** true — состояние изменилось и строки перекрашены. */
  function syncPlaying(p, { force = false } = {}) {
    if (!alive || !playing) return false;
    const st = p || store.get().player;
    if (!force && st.currentId === lastCur && st.playing === lastPlaying) return false;
    lastCur = st.currentId; lastPlaying = st.playing;
    listEl.querySelectorAll(rowSel).forEach(row => {
      const cur = !!st.currentId && idOf(row) === st.currentId;
      row.classList.toggle('is-current', cur);
      if (playing.mode === 'slot') paintSlot(row, cur, st);
      else paintInline(row, cur, st);
    });
    return true;
  }

  /* ---------- делегирование ---------- */
  const onPointerDown = e => { downOnControl = !!controlOf(e); };
  const onPointerCancel = () => { downOnControl = false; };

  const onClick = e => {
    if (!alive) return;
    const fromControl = downOnControl;
    downOnControl = false;
    const more = onMore ? controlOf(e) : null;
    if (more && listEl.contains(more)) { e.stopPropagation(); onMore(more, e); return; }
    /* Палец соскользнул с кнопки на ряд — трек НЕ запускаем. */
    if (fromControl) return;
    const row = e.target.closest(rowSel);
    if (!row || !listEl.contains(row)) return;
    const id = idOf(row);
    /* Режим выбора: тап отмечает трек, а не запускает его. */
    if (pickActive()) {
      if (!id) return;
      try { pick.onToggle(id); }
      catch (err) { console.warn('[TrackList] pick.onToggle', err && err.message); return; }
      paintPick(row, pick.has(id));
      return;
    }
    if (onActivate) onActivate(id, row, e);
  };

  const onKey = e => {
    if (!alive) return;
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest(rowSel);
    if (!row || !listEl.contains(row)) return;
    /* Фокус на кнопке/поле внутри строки — отдаём событие ему. */
    const inner = e.target.closest(INTERACTIVE);
    if (inner && inner !== row) return;
    e.preventDefault();
    row.click();
  };

  /* error не всплывает — слушаем в capture-фазе. */
  const onError = e => {
    if (!alive || !onCoverError) return;
    const img = e.target;
    if (!img || img.tagName !== 'IMG') return;
    if (!img.closest(coverSel)) return;
    const row = img.closest(rowSel);
    const id = idOf(row);
    if (!id) return;
    try { if (onCoverError(id, img, row)) img.remove(); }
    catch (err) { console.warn('[TrackList] onCoverError', err && err.message); }
  };

  listEl.addEventListener('pointerdown', onPointerDown, { passive: true });
  listEl.addEventListener('pointercancel', onPointerCancel, { passive: true });
  listEl.addEventListener('click', onClick);
  listEl.addEventListener('keydown', onKey);
  listEl.addEventListener('error', onError, true);

  const unSub = playing
    ? store.subscribe(['player'], () => syncPlaying(store.get().player),
      s => [s.player.currentId, s.player.playing])
    : null;

  if (playing) syncPlaying(store.get().player, { force: true });

  return {
    syncPlaying,
    /** Перекрасить после пересборки окна виртуального списка. */
    refresh() { return syncPlaying(store.get().player, { force: true }); },
    destroy() {
      alive = false;
      downOnControl = false;
      if (typeof unSub === 'function') unSub();
      listEl.removeEventListener('pointerdown', onPointerDown);
      listEl.removeEventListener('pointercancel', onPointerCancel);
      listEl.removeEventListener('click', onClick);
      listEl.removeEventListener('keydown', onKey);
      listEl.removeEventListener('error', onError, true);
    },
  };
}

// TODO: Future Enhancement — вход в режим выбора долгим тапом по
// строке (pick-контракт уже готов, жест добавляется здесь).
export default { createTrackList };