// js/services/tags/coverCache/tried.js
/* ============================================================
ONYX · Память об отсутствии обложки (RAM-множество id).
Выделено из tags/coverCache.js. Не про блобы и не про ключи:
это отметка «файл уже разобран, обложки в нём нет» — чтобы не
перечитывать теги на каждое уведомление Store.
ВАЖНО (сохранено): markTried ставится только на JS-разборе.
Нативный батч идёт без картинок, и «обложки нет» из него НЕ следует.
Сбрасывается вместе с кэшем обложек (invalidateCovers).
============================================================ */
const tried = new Set();

export function markTried(id) { if (id) tried.add(id); }
export function untried(id) { if (id) tried.delete(id); }
export function wasTried(id) { return tried.has(id); }
export function isTried(id) { return tried.has(id); }
export function clearTried() { tried.clear(); }
export function triedCount() { return tried.size; }

export default { markTried, untried, wasTried, isTried, clearTried, triedCount };