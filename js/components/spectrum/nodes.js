// js/components/spectrum/nodes.js
/* ============================================================
ONYX · Реестр узлов индикатора (единственный владелец Map).
Выделено из components/spectrum.js (партия D). Здесь только
разметка и сбор/подготовка DOM-записей; ни rAF, ни признаков,
 ни покраски.
Правила прежние, ДОСЛОВНО:
· MARKUP — три кольца + ореол + ядро (порядок слоёв важен);
· SELECTOR ловит и канон [data-onyx-eq], и легаси-классы;
· NODE_CAP = 80 записей максимум (виртуальные списки);
· eligible отсекает контейнеры со сложным контентом;
· prepare пересобирает легаси-разметку (5 палок) и гасит кольца
  через opacity !important, мемо-поля стартуют с -1;
· collect переиспользует запись, если core/halo ещё в документе,
  и снимает .is-live у узлов, выпавших из окна.
ВАЖНО: Map ПЕРЕПРИСВАИВАЕТСЯ в collect — потребители обязаны
брать актуальную ссылку через all() на каждом кадре, а не
кэшировать её (иначе покраска уйдёт в осиротевший реестр).
Контракт: MARKUP / all / size / drop / clearLive / clear / collect.
============================================================ */

const NODE_CAP = 80;

export const MARKUP = '<i class="pd-wave"></i><i class="pd-wave"></i><i class="pd-wave"></i>' +
  '<i class="pd-halo"></i><i class="pd-core"></i>';

const SELECTOR = '[data-onyx-eq], .eq, .onyx-eq, .pv-eq, [data-eq], .track-eq, .col-eq, .mini-eq';

let nodes = new Map();           // Element → { core, halo, waves[], last{} }

/** Актуальная карта (collect её переприсваивает). */
export function all() { return nodes; }
export function size() { return nodes.size; }

/** Немедленно исключить контейнер (размонтирование экрана). */
export function drop(el) {
  if (!el) return;
  nodes.delete(el);
  try { el.classList.remove('is-live'); } catch (_) { /* noop */ }
}

export function clearLive() {
  for (const el of nodes.keys()) { try { el.classList.remove('is-live'); } catch (_) { /* noop */ } }
}

export function clear() { nodes.clear(); }

function eligible(el) {
  if (!el || el.nodeType !== 1) return false;
  const n = el.children.length;
  if (n < 1 || n > 8) return false;
  return !el.querySelector('canvas, svg, img, video, input, button');
}

function prepare(el, waveSlots) {
  /* Легаси-разметка (5 палок) или пустой контейнер → пересобираем. */
  if (!el.querySelector('.pd-core')) el.innerHTML = MARKUP;
  const core = el.querySelector('.pd-core');
  const halo = el.querySelector('.pd-halo');
  const waveEls = Array.from(el.querySelectorAll('.pd-wave')).slice(0, waveSlots);
  if (!core || !halo || !waveEls.length) return null;
  el.classList.remove('is-live');
  for (const w of waveEls) w.style.setProperty('opacity', '0', 'important');
  return {
    core, halo, waves: waveEls,
    last: { core: -1, haloS: -1, haloA: -1, wave: waveEls.map(() => ({ s: -1, a: -1 })) },
  };
}

/**
 * Пересобрать реестр по документу.
 * @param {number} waveSlots сколько кольцевых слотов держим на узел
 * @returns {number} число живых записей
 */
export function collect(waveSlots) {
  const found = document.querySelectorAll(SELECTOR);
  const next = new Map();
  for (const el of found) {
    if (next.size >= NODE_CAP) break;
    if (!eligible(el)) continue;
    el.setAttribute('data-onyx-eq', '');
    const prev = nodes.get(el);
    const ready = prev && prev.core.isConnected && prev.halo.isConnected ? prev : prepare(el, waveSlots);
    if (ready) next.set(el, ready);
  }
  for (const el of nodes.keys()) if (!next.has(el)) { try { el.classList.remove('is-live'); } catch (_) { /* noop */ } }
  nodes = next;
  return nodes.size;
}

export default { MARKUP, all, size, drop, clearLive, clear, collect };