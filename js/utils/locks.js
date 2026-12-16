// js/utils/locks.js
/* ============================================================
   ONYX · Per-key мьютекс. Один трек = одна операция записи
   одновременно (Save + Save, Save + Trim не гоняются).
   ============================================================ */
const chains = new Map();

/** Выполняет fn эксклюзивно для key. Возвращает результат fn. */
export function withLock(key, fn) {
  const prev = chains.get(key) || Promise.resolve();
  const run = prev.then(fn, fn);
  // хвост без ошибки, чтобы цепь не отравлялась
  const tail = run.catch(() => {});
  chains.set(key, tail);
  tail.then(() => { if (chains.get(key) === tail) chains.delete(key); });
  return run;
}

export function isLocked(key) { return chains.has(key); }

// TODO: Future Enhancement — таймаут ожидания lock с уведомлением UI.
export default { withLock, isLocked };