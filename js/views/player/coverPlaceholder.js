// js/views/player/coverPlaceholder.js
/* ============================================================
ONYX · Плейсхолдер обложки плеера.
Выделено из views/player/cover.js: поиск/создание узла и показ
были вписаны в конвейер качества вместе с кроссфейдом и ретраями.
Правила прежние, ДОСЛОВНО:
· сначала ищем ИЗВЕСТНЫЙ узел разметки ([data-cover-ph], [data-ph],
  .pv-cover-ph, .player-cover-ph) — он принадлежит dom.js;
· иначе первый не-IMG ребёнок с SVG (легаси-разметка);
· иначе создаём свой .pv-cover-fallback (инлайн-геометрия, иконка
  disc 34%) и помечаем phOwned — только свой узел удаляется;
· показ переключает .hidden + display у узла и классы
  is-empty/is-loaded у хоста (их читает css/player-cover.css).
Узел ищется ЛЕНИВО при первом show — как в исходной версии.
Контракт: createCoverPlaceholder({host}) → { show(on), destroy() }.
============================================================ */
import { icon } from '../../utils/icons.js';

export function createCoverPlaceholder({ host } = {}) {
  if (!host) {
    console.warn('[PlayerCover] placeholder: host не передан — плейсхолдер не смонтирован');
    return { show() {}, destroy() {} };
  }

  let ph = null;
  let phOwned = false;

  function find() {
    const known = host.querySelector('[data-cover-ph], [data-ph], .pv-cover-ph, .player-cover-ph');
    if (known) return known;

    for (const k of Array.from(host.children)) {
      if (k.tagName === 'IMG') continue;
      if (k.tagName === 'svg' || k.querySelector('svg')) return k;
    }

    const el = document.createElement('span');
    el.className = 'pv-cover-fallback';
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = [
      'position:absolute', 'inset:0', 'display:grid', 'place-items:center',
      'color:var(--text-3, currentColor)', 'opacity:.55', 'pointer-events:none',
      'transition:opacity var(--motion-med, 240ms) var(--ease, ease)',
    ].join(';');
    el.innerHTML = icon('disc');
    const svg = el.querySelector('svg');
    if (svg) { svg.style.width = '34%'; svg.style.height = '34%'; }
    host.insertBefore(el, host.firstChild);
    phOwned = true;
    return el;
  }

  function show(on) {
    if (!ph) ph = find();
    if (!ph) return;
    ph.classList.toggle('hidden', !on);
    ph.style.display = on ? '' : 'none';
    host.classList.toggle('is-empty', on);
    host.classList.toggle('is-loaded', !on);
  }

  return {
    show,
    destroy() {
      if (ph && phOwned) { try { ph.remove(); } catch (_) { /* noop */ } }
      ph = null;
      phOwned = false;
      host.classList.remove('is-loaded', 'is-empty');
    },
  };
}

export default { createCoverPlaceholder };