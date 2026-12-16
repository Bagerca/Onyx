// js/utils/pool.js
/* ============================================================
ONYX · Ограничитель параллелизма (бывший makeLoader из
collectionsView, запертый внутри вьюхи). Универсальный:
push(fn, done) — fn возвращает Promise, done получает результат
(или null при отказе). clear() сбрасывает очередь (токен
устаревания рендера остаётся у потребителя).
Потребители: collectionsView (обложки), далее coverLoader.
============================================================ */

export function createPool(limit) {
  let active = 0;
  const queue = [];
  const pump = () => {
    while (active < limit && queue.length) {
      const job = queue.shift();
      active++;
      Promise.resolve()
        .then(job.fn)
        .then(job.done)
        .catch(() => job.done(null))
        .finally(() => { active--; pump(); });
    }
  };
  return {
    push(fn, done) { queue.push({ fn, done }); pump(); },
    clear() { queue.length = 0; },
    get pending() { return queue.length; },
    get active() { return active; },
  };
}

export default { createPool };