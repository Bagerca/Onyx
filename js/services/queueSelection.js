// js/services/queueSelection.js
/* ============================================================
ONYX · Режим массового выбора треков для очереди.
Состояние живёт В STORE (ui.queuePick = {active, ids}) — инвариант
«компоненты подписаны на Store»: строки списков читают его при
рендере, панель выбора (components/selectionBar.js) красит счётчик
по подписке, вьюхи переключают режим по смене active.
Сервис — единственный писатель состояния:
· start()  — вход в режим (повторный вход сохраняет уже отмеченное);
· toggle() — отметить/снять трек (идемпотентно, новый массив ids);
· cancel() — выход без добавления;
· confirm(source) — добавить отмеченное в очередь ОДНИМ вызовом
  player.addManyToQueue (исчезнувшие после рескана треки и дубли
  отфильтровываются), тост и выход из режима.
Сервис не знает про DOM и навигацию: переход в библиотеку делает
шторка очереди, монтаж панели — вьюха.
============================================================ */
import store from '../store.js';
import player from '../components/player.js';
import { toast } from '../components/modal.js';
import { t } from '../utils/strings.js';

const pick = () => store.get().ui.queuePick || { active: false, ids: [] };

export function isActive() { return !!pick().active; }
export function ids() { return (pick().ids || []).slice(); }
export function count() { return (pick().ids || []).length; }
export function has(id) { return !!id && (pick().ids || []).includes(id); }

/** Вход в режим выбора. Повторный вход не сбрасывает отметки. */
export function start() {
  if (isActive()) return;
  store.setUi({ queuePick: { active: true, ids: [] } });
  console.log('[QueuePick] режим выбора включён');
}

export function cancel() {
  if (!isActive() && !count()) return;
  store.setUi({ queuePick: { active: false, ids: [] } });
  console.log('[QueuePick] режим выбора выключен');
}

/** Отметить/снять трек. Возвращает новое состояние отметки. */
export function toggle(id) {
  if (!id || !isActive()) return false;
  const cur = pick().ids || [];
  const on = !cur.includes(id);
  const idsNext = on ? [...cur, id] : cur.filter(x => x !== id);
  store.setUi({ queuePick: { active: true, ids: idsNext } });
  return on;
}

/**
 * Добавить отмеченное в очередь и выйти из режима.
 * @param {Object|null} source дескриптор источника экрана (library/album/artist/list)
 * @returns {{added:number}} сколько треков реально добавлено
 */
export function confirm(source) {
  const picked = ids().filter(id => store.findTrack(id));
  if (!picked.length) {
    cancel();
    return { added: 0 };
  }
  let added = 0;
  try {
    added = player.addManyToQueue(picked, source || null);
  } catch (e) {
    console.error('[QueuePick] массовое добавление не удалось:', e);
  }
  toast(added ? t('queue.pick.added', { n: added }) : t('queue.already'), added ? 'success' : 'info');
  cancel();
  return { added };
}

// TODO: Future Enhancement — «выбрать все видимые» и выбор по альбому
// поверх того же состояния (кнопка в панели выбора).
export default { start, cancel, confirm, toggle, has, ids, count, isActive };