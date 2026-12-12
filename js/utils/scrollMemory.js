/* ============================================================
   ONYX · Память прокрутки. Позиции списков живут вне компонентов,
   поэтому возврат на вкладку восстанавливает место, а не начало.
   Ключ = маршрут + тип контейнера + индекс. Зеркало в sessionStorage
   переживает перезагрузку; при пустом/укоротившемся списке браузер
   сам ограничивает offset.
   ============================================================ */
const SS_KEY = 'onyx.scroll';
const MAX_KEYS = 120;
const positions = new Map();
let loaded = false;

function load() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = sessionStorage.getItem(SS_KEY);
    if (!raw) return;
    const obj = JSON.parse(raw);
    Object.keys(obj).forEach(k => { if (typeof obj[k] === 'number' && obj[k] > 0) positions.set(k, obj[k]); });
  } catch (e) { console.warn('[Scroll] restore', e); }
}
let persistTimer = 0;
function persist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = 0;
    try {
      const obj = {};
      for (const [k, v] of positions) obj[k] = Math.round(v);
      sessionStorage.setItem(SS_KEY, JSON.stringify(obj));
    } catch (e) { console.warn('[Scroll] persist', e); }
  }, 400);
}
function prune() {
  while (positions.size > MAX_KEYS) {
    const oldest = positions.keys().next().value;
    positions.delete(oldest);
  }
}
export function getScroll(key) { load(); return positions.get(key) || 0; }
export function setScroll(key, value) {
  load();
  const v = Math.max(0, Number(value) || 0);
  if (v === 0) positions.delete(key); else positions.set(key, v);
  prune(); persist();
}
export function restoreScroll(key, el) {
  if (!el) return 0;
  const p = getScroll(key);
  if (p > 0) el.scrollTop = p;
  return el.scrollTop;
}
export function rememberScroll(key, el) {
  if (!el) return () => {};
  let raf = 0;
  const save = () => setScroll(key, el.scrollTop);
  const onScroll = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; save(); });
  };
  el.addEventListener('scroll', onScroll, { passive: true });
  return () => {
    if (raf) cancelAnimationFrame(raf);
    save();
    el.removeEventListener('scroll', onScroll);
  };
}
export function clearScroll(prefix) {
  load();
  for (const k of [...positions.keys()]) if (!prefix || k.startsWith(prefix)) positions.delete(k);
  persist();
}
export default { getScroll, setScroll, restoreScroll, rememberScroll, clearScroll };