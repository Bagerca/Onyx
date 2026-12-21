// js/utils/timers.js
/* ============================================================
ONYX · Единый реестр отложенных таймеров компонента.
УНИФИКАЦИЯ (партия U1): паттерн «timers Set + later() + гашение
в destroy» был написан вручную пять раз: miniPlayer/swipe.js,
sortSheet.js, chipInput.js, iconInspector.js, player/cover.js.
Теперь правило одно здесь; проводка потребителей — партия U1b.

Контракт: createTimers({ label, isAlive }) → { later, clear, size }.
· later(fn, ms) — setTimeout с авто-снятием id из реестра; колбэк
  НЕ выполняется, если isAlive() вернул false (компонент ушёл);
  исключение колбэка логируется '[label] timer' и не роняет UI;
· clear() — гасит ВСЕ незавершённые таймеры (вызывать в destroy);
· size — сколько таймеров в полёте (диагностика).

Поведение перенесено 1:1: порядок «delete id → alive-гейт → try fn»
совпадает с исходными копиями (swipe/sortSheet), later возвращает id.
Модуль чистый: ничего не импортирует, DOM/Store не знает.
============================================================ */

/**
 * @param {Object} [o]
 * @param {string} [o.label]        префикс лога ошибок (например 'MiniSwipe')
 * @param {()=>boolean} [o.isAlive] гейт живости компонента (не обязателен)
 */
export function createTimers({ label = 'Timers', isAlive = null } = {}) {
  const ids = new Set();
  const alive = () => (typeof isAlive === 'function' ? !!isAlive() : true);
  return {
    later(fn, ms) {
      const id = setTimeout(() => {
        ids.delete(id);
        if (!alive()) return;
        try { fn(); } catch (e) { console.error('[' + label + '] timer', e); }
      }, ms);
      ids.add(id);
      return id;
    },
    clear() {
      for (const id of ids) clearTimeout(id);
      ids.clear();
    },
    get size() { return ids.size; },
  };
}

// TODO: Future Enhancement — реестр интервалов (setInterval) тем же
// контрактом, если появятся компоненты с периодическими задачами.
export default { createTimers };