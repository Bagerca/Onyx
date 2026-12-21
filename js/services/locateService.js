// js/services/locateService.js
/* ============================================================
ONYX · «Найти играющий трек» — единая логика поиска строки.
Кнопка в мини-плеере просит найти текущий трек В ТЕКУЩЕМ списке:
· вьюха на время монтажа регистрирует провайдера (fn(id) → true,
если строка найдена и показана); отписка обязательна в cleanup;
· провайдер вернул false (трека тут нет / экран без списка) →
запоминаем отложенный запрос и уходим в библиотеку, которая
забирает его после монтирования;
· прокрутка к индексу — общий VirtualList.scrollToIndex (U2);
· подсветка — временный класс .is-located на ВНУТРЕННЕЙ строке
(обёртка VirtualList живёт со своим translate3d, её не трогаем).
Отложенный запрос протухает за PENDING_TTL_MS: случайный заход
в библиотеку через минуту не должен внезапно прокручивать список.
ИЗМЕНЕНО (партия U1b-2): селектор строки экранируется ОБЩИМ
utils/dom.cssEscape (через фасад helpers) вместо голого CSS.escape.
ИЗМЕНЕНО (партия U2): инлайн-формула прокрутки заменена общим
VirtualList.scrollToIndex(index) (владелец геометрии один).
Fallback на прежнюю формулу сохранён для списков без метода.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import { toast } from '../components/modal.js';
import { t } from '../utils/strings.js';
import { cssEscape } from '../utils/helpers.js';

const PULSE_MS = 1600;
const PENDING_TTL_MS = 5000;
let provider = null;
let pendingId = null;
let pendingAt = 0;
let pulseTimer = 0;
let pulseEl = null;
let revealToken = 0;

function clearPulse() {
  if (pulseTimer) { clearTimeout(pulseTimer); pulseTimer = 0; }
  if (pulseEl) {
    try { pulseEl.classList.remove('is-located'); } catch (_) { /* noop */ }
    pulseEl = null;
  }
}
function pulse(row) {
  clearPulse();
  pulseEl = row;
  row.classList.add('is-located');
  pulseTimer = setTimeout(() => { pulseTimer = 0; clearPulse(); }, PULSE_MS);
}

/**
 * Вьюха со списком регистрирует умение найти трек у себя.
 * @param {(id:string)=>boolean} fn true — строка найдена и показана
 * @returns {()=>void} отписка (обязательно в cleanup вьюхи)
 */
export function registerProvider(fn) {
  if (typeof fn !== 'function') return () => {};
  provider = fn;
  return () => { if (provider === fn) provider = null; };
}

/** Отложенный запрос (переход из чужого плейлиста). Одноразовый. */
export function consumePending() {
  const id = pendingId;
  const fresh = !!id && (Date.now() - pendingAt) < PENDING_TTL_MS;
  pendingId = null;
  pendingAt = 0;
  return fresh ? id : null;
}

/**
 * Прокрутить виртуальный список к строке и подсветить её.
 * @param {{listEl:HTMLElement, vlist:Object, index:number, id:string, idAttr?:string}} o
 */
export function revealInList({ listEl, vlist, index, id, idAttr = 'data-id' }) {
  if (!listEl || !vlist || !id || !(index >= 0)) return false;
  const mine = ++revealToken;
  try {
    if (typeof vlist.scrollToIndex === 'function') vlist.scrollToIndex(index);
    else {
      const rowH = vlist.rowH || 64;
      const h = listEl.clientHeight || 0;
      listEl.scrollTop = Math.max(0, index * rowH - h / 2 + rowH / 2);
    }
  } catch (e) { console.warn('[Locate] scrollToIndex', e && e.message); }
  /* Строки вне окна не существуют в DOM — сначала пересобираем окно. */
  requestAnimationFrame(() => {
    if (mine !== revealToken) return;
    try { vlist.render(true); } catch (e) { console.warn('[Locate] render', e && e.message); }
    let row = null;
    try { row = listEl.querySelector(`[${idAttr}="${cssEscape(id)}"]`); }
    catch (e) { console.warn('[Locate] селектор строки', e && e.message); }
    if (!row) { console.warn('[Locate] строка не попала в окно списка:', id); return; }
    pulse(row);
  });
  return true;
}

/** Главный вход: найти играющий (или стоящий на паузе) трек. */
export function locateCurrent() {
  const id = store.get().player.currentId;
  if (!id || !store.findTrack(id)) {
    toast(t('player.locateNoTrack'), 'info');
    return false;
  }
  let handled = false;
  if (provider) {
    try { handled = !!provider(id); }
    catch (e) { console.error('[Locate] провайдер списка упал', e); handled = false; }
  }
  if (handled) {
    console.log('[Locate] трек найден на текущем экране:', id);
    return true;
  }
  const path = router.current();
  if (path === '/library') {
    /* Уже в библиотеке и провайдер не нашёл — трека в индексе нет. */
    console.warn('[Locate] трек не найден в библиотеке:', id);
    toast(t('player.locateNotFound'), 'warning');
    return false;
  }
  pendingId = id;
  pendingAt = Date.now();
  console.log('[Locate] трека нет в текущем списке (' + path + ') → библиотека');
  toast(t('player.locateFallback'), 'info');
  router.navigate('/library');
  return true;
}
// TODO: Future Enhancement — поиск трека в очереди (шторка плеера)
// тем же провайдером, без изменений кнопки.
export default { registerProvider, consumePending, revealInList, locateCurrent };