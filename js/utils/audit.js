// js/utils/audit.js
/* ============================================================
   ONYX · CoverAudit — структурированный журнал всех мутаций
   обложек и записей тегов. Кольцевой буфер в localStorage.
   Смотреть: window.__onyxAudit.dump() в консоли / logcat.
   ============================================================ */
const KEY = 'onyx.audit.v1';
const CAP = 400;

let ring = [];
try {
  const raw = localStorage.getItem(KEY);
  if (raw) ring = JSON.parse(raw) || [];
} catch (e) { console.warn('[Audit] не удалось прочитать журнал', e && e.message); ring = []; }

let flushTimer = 0;
function flush() {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(ring)); }
    catch (e) { console.warn('[Audit] не удалось сохранить журнал', e && e.message); }
  }, 250);
}

/** Событие аудита: ev — короткое имя, data — плоский объект фактов. */
export function audit(ev, data = {}) {
  const rec = { t: Date.now(), ev, ...data };
  ring.push(rec);
  if (ring.length > CAP) ring.splice(0, ring.length - CAP);
  console.log(`[Audit] ${ev}`, JSON.stringify(data));
  flush();
  return rec;
}

export function dump() {
  console.table(ring.slice(-80));
  return ring.slice();
}

export function clear() {
  ring = [];
  try { localStorage.removeItem(KEY); } catch (_) { /* noop */ }
  console.log('[Audit] журнал очищен');
}

window.__onyxAudit = { dump, clear };

// TODO: Future Enhancement — экспорт журнала файлом через Share для баг-репортов.
export default { audit, dump, clear };