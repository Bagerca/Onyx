// js/components/screenAccent.js
/* ============================================================
ONYX · ЕДИНЫЙ контроллер акцента экрана (адаптивная тема) — v2.
Раньше эта логика была написана трижды: artistView
(applyArtistAccent + artistAccentCache), detailView
(applyAlbumAccent + albumAccentCache) и playerView
(applyTrackAccent + accentSig). Здесь собрано то, что у них общее:
· токен-защита от устаревших async-ответов;
· чтение режима темы (data-mode) в момент покраски;
· общий LRU-кэш доминанты по cacheKey (idbKey аватара /
  coverKey обложки) — повторный заход красится мгновенно;
· MutationObserver за data-theme/data-mode;
· снятие скоуп-переменных при destroy.
РАЗЛИЧИЯ ЭКРАНОВ ИНЖЕКТИРУЮТСЯ:
  resolve(subject, isStale) → { hex } (готовый цвет, плеер)
                            | { url, cacheKey } (арт для доминанты)
                            | null (нет арта — честный нейтральный).
ИЗМЕНЕНО (v2, партия D): три АДДИТИВНЫЕ опции, чтобы плеер и
альбом переехали сюда без потери своего поведения:
· resolveSync(subject) — мгновенная покраска сохранённым цветом
  ДО первого await (плеер красится из RAM без flash нейтральным);
· sigOf(subject) — мемо «субъект + тема + режим не изменились»:
  refreshTrack() зовётся на каждый батч тегов, без мемо каждый
  вызов писал бы скоуп и слал 'onyx:accent' (пульс перезапускался);
· hex() — текущий цвет скоупа (шторка очереди живёт в top-layer
  ВНЕ .pv-root и красится отдельно).
Повторная запись отсекается парой (hex, mode): одинаковая палитра
не пишется дважды, но смена режима перекрашивает даже тот же hex.
Контракт v1 сохранён: { apply, refresh, destroy } (+ hex).
Цвета пишет ТОЛЬКО utils/accentPalette.applyAccentVars — пять
инлайн-токенов, CSS-классы не трогаются.
ИЗМЕНЕНО (партия U1b-3): локальный modeOf() удалён — единое
чтение режима документа themes.currentMode() (themes — владелец
режима; правило больше не дублируется в трёх местах).
============================================================ */
import store from '../store.js';
import { dominantColor } from '../utils/backdrop.js';
import { parseColor } from '../utils/color.js';
import { buildPalette, applyAccentVars, rgbToHex } from '../utils/accentPalette.js';
import { ADAPTIVE_THEME_ID, currentMode } from '../themes.js';

/* Кэш доминанты общий на приложение: ключи аватаров (artist:…) и
   обложек (id:mtime:v5) не пересекаются, поэтому один Map безопасен. */
const CACHE_CAP = 160;
const hexCache = new Map();   // cacheKey → hex | null
function cachePut(key, hex) {
  if (!key) return;
  hexCache.set(key, hex);
  while (hexCache.size > CACHE_CAP) {
    hexCache.delete(hexCache.keys().next().value);
  }
}
const NOOP = { apply() {}, refresh() {}, hex() { return null; }, destroy() {} };

/**
 * @param {Object} o
 * @param {HTMLElement} o.root       скоуп (.col-detail / .pv-root)
 * @param {(subject:any, isStale:()=>boolean)=>Promise<any>|any} o.resolve
 * @param {(subject:any)=>({hex:string}|null)} [o.resolveSync] мгновенная покраска
 * @param {(subject:any)=>string} [o.sigOf]  мемо пропуска повторов
 * @param {()=>any} [o.getSubject]   свежий субъект для observer/refresh
 * @param {()=>boolean} [o.enabled]  гейт темы (по умолчанию Onyx Adaptive)
 */
export function createScreenAccent({
  root,
  resolve,
  resolveSync = null,
  sigOf = null,
  getSubject = null,
  enabled = null,
} = {}) {
  if (!root || typeof resolve !== 'function') {
    console.warn('[Accent] root или resolve не заданы — акцент не смонтирован');
    return NOOP;
  }
  let alive = true;
  let token = 0;
  let current = null;
  let lastSig = null;
  let lastHex = null;
  let lastMode = null;
  const isEnabled = () => (typeof enabled === 'function'
    ? !!enabled()
    : store.get().settings.theme === ADAPTIVE_THEME_ID);
  const subjectNow = () => (typeof getSubject === 'function' ? getSubject() : current);

  /* Одна точка записи DOM: режим читается в момент покраски,
     идентичная палитра повторно не пишется. */
  function paint(hex, mine) {
    if (!alive || mine !== token) return;
    const mode = currentMode();
    const h = hex || null;
    if (h === lastHex && mode === lastMode) return;
    lastHex = h;
    lastMode = mode;
    applyAccentVars(root, h ? buildPalette(h, mode) : null);
  }
  async function apply(subject) {
    /* Мемо (плеер): субъект/тема/режим прежние — ничего не делаем. */
    if (typeof sigOf === 'function') {
      let sig = null;
      try { sig = sigOf(subject); }
      catch (e) { console.warn('[Accent] sigOf:', e && e.message); }
      if (sig != null && sig === lastSig) return;
      lastSig = sig;
    }
    const mine = ++token;
    current = subject || null;
    /* Не адаптивная тема / нет субъекта — скоуп снят, ничего не считаем. */
    if (!subject || !isEnabled()) { paint(null, mine); return; }
    const stale = () => !alive || mine !== token;
    /* Мгновенный слой: сохранённый цвет без ожидания файла/декода. */
    if (typeof resolveSync === 'function') {
      let sync = null;
      try { sync = resolveSync(subject); }
      catch (e) { console.warn('[Accent] resolveSync:', e && e.message); }
      paint(sync && sync.hex, mine);
    }
    let res = null;
    try { res = await resolve(subject, stale); }
    catch (e) { console.warn('[Accent] resolve:', e && e.message); }
    if (stale()) return;
    if (!res) { paint(null, mine); return; }
    /* Готовый цвет (ручной/сохранённый) — без декода картинки. */
    if (res.hex) { paint(res.hex, mine); return; }
    if (!res.url) { paint(null, mine); return; }
    const key = res.cacheKey || null;
    if (key && hexCache.has(key)) { paint(hexCache.get(key), mine); return; }
    let hex = null;
    try {
      const css = await dominantColor(res.url);
      hex = css ? rgbToHex(parseColor(css)) : null;
    } catch (e) { console.warn('[Accent] доминанта:', e && e.message); }
    if (stale()) return;
    cachePut(key, hex);
    paint(hex, mine);
  }
  /* Тема/режим меняются на <html>: ловим и настройки, и системный
     переворот (applyTheme пишет dataset без изменения settings.mode). */
  let mo = null;
  try {
    mo = new MutationObserver(() => apply(subjectNow()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode', 'data-theme'] });
  } catch (e) { console.warn('[Accent] observer:', e && e.message); }
  // TODO: Future Enhancement — палитра из 2–3 доминант (многоцветная аура).
  return {
    apply,
    /** Принудительно: сброс мемо + свежий субъект (смена цвета трека). */
    refresh() { lastSig = null; apply(subjectNow()); },
    /** Текущий цвет скоупа (для top-layer шторки очереди). */
    hex() { return lastHex; },
    destroy() {
      alive = false;
      token++;
      if (mo) { try { mo.disconnect(); } catch (_) { /* noop */ } mo = null; }
      applyAccentVars(root, null);   // скоуп снят до сноса экрана
    },
  };
}
export default { createScreenAccent };