// js/components/iconInspector.js
/* ============================================================
ONYX · Инспектор иконок: все ключи реестра utils/icons.js.
Широкая модалка: поиск + сетка плиток (превью + ключ + имя
файла). Тап по плитке копирует имя файла (<key>.svg) общим
helpers.copyText; тост + галочка-вспышка поверх плитки
(паттерн chipInput). Поиск фильтрует по ключу/имени файла.
Cleanup: слушатели снимаются и таймеры гасятся по close.
ИЗМЕНЕНО (партия U1b): локальный Set таймеров вспышки заменён
ОБЩИМ utils/timers.js — тот же реестр, что у chipInput/swipe/
sortSheet/player-cover. Поведение и классы 1:1.
============================================================ */
import { icons, icon } from '../utils/icons.js';
import { openModal, toast } from './modal.js';
import { esc, copyText, debounce } from '../utils/helpers.js';
import { t } from '../utils/strings.js';
import { createTimers } from '../utils/timers.js';

const FLASH_MS = 900;

export function openIconInspector() {
  const keys = Object.keys(icons);
  let alive = true;
  /* Единый реестр таймеров вспышки копирования. */
  const timers = createTimers({ label: 'IconInspector', isAlive: () => alive });
  const body = document.createElement('div');
  body.className = 'icon-insp';
  body.innerHTML = `
<div class="icon-insp-bar">
<div class="searchbar">${icon('search')}<input class="input" data-isearch type="search" placeholder="${esc(t('icons.search'))}" autocomplete="off"></div>
<span class="icon-insp-count" data-icount></span>
</div>
<p class="form-hint muted">${esc(t('icons.hint'))}</p>
<div class="icon-grid" data-igrid></div>
<div class="icon-insp-empty hidden" data-iempty>${esc(t('icons.empty'))}</div>`;
  const grid = body.querySelector('[data-igrid]');
  const countEl = body.querySelector('[data-icount]');
  const emptyEl = body.querySelector('[data-iempty]');
  const searchEl = body.querySelector('[data-isearch]');

  function tileHtml(k) {
    const file = k + '.svg';
    const hint = t('icons.copyHint', { name: file });
    return `
<button type="button" class="icon-tile" data-ikey="${esc(k)}" title="${esc(hint)}" aria-label="${esc(hint)}">
<span class="icon-tile-art" aria-hidden="true">${icon(k)}</span>
<span class="icon-tile-name">${esc(k)}</span>
<span class="icon-tile-file">${esc(file)}</span>
<span class="icon-tile-done" aria-hidden="true">${icon('check')}</span>
</button>`;
  }
  function render() {
    if (!alive) return;
    const q = searchEl.value.trim().toLowerCase();
    const list = q
      ? keys.filter(k => k.toLowerCase().includes(q) || (k + '.svg').toLowerCase().includes(q))
      : keys;
    grid.innerHTML = list.map(tileHtml).join('');
    countEl.textContent = t('icons.count', { shown: list.length, total: keys.length });
    emptyEl.classList.toggle('hidden', list.length > 0);
    grid.classList.toggle('hidden', list.length === 0);
  }
  async function copyKey(k, tile) {
    const file = k + '.svg';
    const ok = await copyText(file);
    if (!alive) return;
    toast(ok ? t('icons.copied', { name: file }) : t('icons.copyFail'), ok ? 'success' : 'warning', 2200);
    console.log('[IconInspector] копирование имени файла:', file, ok ? 'ok' : 'fail');
    if (!ok || !tile) return;
    tile.classList.add('is-copied');
    timers.later(() => {
      try { tile.classList.remove('is-copied'); } catch (_) { /* noop */ }
    }, FLASH_MS);
  }
  const onGridClick = e => {
    const tile = e.target.closest('[data-ikey]');
    if (tile) copyKey(tile.dataset.ikey, tile);
  };
  const onSearch = debounce(render, 120);
  grid.addEventListener('click', onGridClick);
  searchEl.addEventListener('input', onSearch);

  const dispose = () => {
    if (!alive) return;
    alive = false;
    timers.clear();
    grid.removeEventListener('click', onGridClick);
    searchEl.removeEventListener('input', onSearch);
  };
  const m = openModal({
    title: t('icons.title'),
    body,
    wide: true,
    actions: [{ label: t('common.close'), kind: 'ghost' }],
    onClose: dispose,
  });
  render();
  console.log('[IconInspector] открыт:', keys.length, 'иконок');
  return m;
}
export default { openIconInspector };