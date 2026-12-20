// js/components/player/resumeStore.js
/* ============================================================
ONYX · Персист позиции воспроизведения (resume).

ФИКС «ПОСЛЕ ПЕРЕЗАГРУЗКИ ТРЕК ИГРАЕТ С НАЧАЛА»:
персист был чистым debounce(1500). Тики позиции приходят каждые
250–500 мс и СБРАСЫВАЛИ таймер — пока трек играл, снимок не
записывался ни разу. В localStorage лежала позиция момента старта
(0) или последней паузы, поэтому reload всегда начинал сначала.

Теперь THROTTLE с гарантированным окном: не чаще раза в intervalMs,
но и не реже — взведённый таймер тики не сбрасывают. Плюс немедленная
запись (flush) на смену трека/паузу/стоп и при уходе страницы
(pagehide + visibilitychange:hidden) — именно эти события переживает
перезагрузка вкладки и сворачивание приложения на Android.

Модуль не знает про плеер: читает Store и пишет store.persistResume.
============================================================ */
import store from '../../store.js';

const INTERVAL_MS = 4000;

export function createResumeStore({ intervalMs = INTERVAL_MS } = {}) {
  let alive = true;
  let lastAt = 0;
  let timer = 0;
  let writes = 0;

  function snapshot() {
    const p = store.get().player;
    const keepQueue = store.get().settings.keepQueue;
    return {
      queue: keepQueue ? (p.queue || []) : [],
      currentId: p.currentId || null,
      position: Number(p.position) || 0,
      repeat: p.repeat || 'off',
      shuffle: !!p.shuffle,
    };
  }

  function write(why) {
    if (timer) { clearTimeout(timer); timer = 0; }
    if (!alive) return false;
    const snap = snapshot();
    lastAt = Date.now();
    writes++;
    try {
      store.persistResume(snap);
      /* Тиковая запись молчит (каждые 4 с), значимые события — в лог. */
      if (why && why !== 'tick') {
        console.log('[Resume] снимок сохранён (' + why + '):',
          snap.currentId || 'нет трека', 'pos', snap.position.toFixed(1));
      }
      return true;
    } catch (e) {
      console.warn('[Resume] запись не удалась:', e && e.message);
      return false;
    }
  }

  /** Немедленно: смена трека, пауза, стоп, уход страницы. */
  function flush(why = 'flush') { return write(why); }

  /** Тик позиции: throttle, а не debounce — окно гарантировано. */
  function schedule() {
    if (!alive) return;
    const left = intervalMs - (Date.now() - lastAt);
    if (left <= 0) { write('tick'); return; }
    if (timer) return;                 // уже взведён: тики его НЕ сбрасывают
    timer = setTimeout(() => { timer = 0; write('tick'); }, left);
  }

  const onPageHide = () => flush('pagehide');
  const onVisibility = () => { if (document.hidden) flush('hidden'); };

  window.addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVisibility);

  console.log('[Resume] персист позиции: throttle', intervalMs, 'мс + flush по уходу страницы');

  return {
    schedule,
    flush,
    stats: () => ({ writes, lastAt, pending: !!timer, intervalMs }),
    destroy() {
      if (!alive) return;
      flush('destroy');
      alive = false;
      if (timer) { clearTimeout(timer); timer = 0; }
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
    },
  };
}

export default { createResumeStore };