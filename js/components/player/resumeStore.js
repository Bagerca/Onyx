// js/components/player/resumeStore.js
/* ============================================================
ONYX · Персист воспроизведения (resume).
THROTTLE с гарантированным окном: тики позиции не сбрасывают таймер,
плюс немедленный flush на смену трека/паузу/стоп и уход страницы.

ИЗМЕНЕНО (УНИФИКАЦИЯ КОНТЕКСТА): снимок несёт не только позицию и
ручную очередь, но и КОНТЕКСТ + ЯКОРЬ + сид перемешивания. После
перезапуска «далее» и «назад» продолжаются в том же списке и в том
же порядке, а не сваливаются в начало библиотеки.
Сыгранная очередь (queueTrail) не персистится: это история текущей
сессии. Снимок списка-контекста длиннее CONTEXT_IDS_CAP подменяется
библиотекой — localStorage не должен хранить мегабайты id.
============================================================ */
import store from '../../store.js';

const INTERVAL_MS = 4000;
const CONTEXT_IDS_CAP = 600;

export function createResumeStore({ intervalMs = INTERVAL_MS } = {}) {
  let alive = true;
  let lastAt = 0;
  let timer = 0;
  let writes = 0;

  function contextForSave() {
    const ctx = store.get().player.context || null;
    if (!ctx) return null;
    if (ctx.kind === 'list' && Array.isArray(ctx.ids) && ctx.ids.length > CONTEXT_IDS_CAP) {
      return { kind: 'library', key: '', name: '' };
    }
    return { ...ctx };
  }

  function snapshot() {
    const p = store.get().player;
    const keepQueue = store.get().settings.keepQueue;
    return {
      queue: keepQueue ? (p.queue || []) : [],
      currentId: p.currentId || null,
      anchorId: p.anchorId || null,
      context: contextForSave(),
      position: Number(p.position) || 0,
      repeat: p.repeat || 'off',
      shuffle: !!p.shuffle,
      shuffleSeed: Number(p.shuffleSeed) || 0,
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
    if (timer) return;
    timer = setTimeout(() => { timer = 0; write('tick'); }, left);
  }

  const onPageHide = () => flush('pagehide');
  const onVisibility = () => { if (document.hidden) flush('hidden'); };
  window.addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVisibility);
  console.log('[Resume] персист позиции и контекста: throttle', intervalMs, 'мс + flush по уходу страницы');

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