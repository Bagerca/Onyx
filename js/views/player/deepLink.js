// js/views/player/deepLink.js
/* ============================================================
ONYX · Deep-link и адресация экрана «Сейчас играет».
Выделено из views/playerView.js (рефакторинг, партия C · шов 4):
оркестратор держал резолв маршрута, grace-окно своего deep-link,
legacy-алиас триммера и синхронизацию URL рядом с покраской UI.
Здесь ТОЛЬКО навигационная логика:
· installLegacyAlias() — #/trimmer… → канонический #/trim…
  (слушатель hashchange + немедленный вызов, как в исходнике);
· createDeepLink(ctx) — резолв маршрута (resolveTrackInfo),
  решение «показать трек маршрута или живой плеер», запуск
  cmd.playTrack для своего deep-link, activeTrack() и syncRoute().
ПОВЕДЕНИЕ 1:1, ДОСЛОВНО (недавние фиксы сохранены):
· возврат по истории (back/forward) к живому плееру НЕ перехватывает
  управление у играющего трека — кроме случая viaLineage;
· viaLineage (id устарел после rename) — это ТОТ ЖЕ трек, он
  показывается и играется, а не подменяется живым плеером;
· DEEPLINK_GRACE_MS = 5000: свой deep-link ждём, прежде чем снова
  доверять URL-синку (web-ветка плеера ставит currentId после await);
· syncRoute приводит адрес router.replaceSilent БЕЗ перемонтирования
  (обложка/пульс/скролл/фокус живут), только на /player и /track/*.
Слушатель hashchange живёт всё время приложения (как в исходнике) —
он снимается вместе с документом, а не с экраном.
============================================================ */
import router from '../../router.js';
import { resolveTrackInfo } from '../../utils/resolveTrack.js';
import * as cmd from './adapter.js';

/* Сколько ждём свой deep-link, прежде чем снова доверять URL-синку. */
const DEEPLINK_GRACE_MS = 5000;

/** Legacy-алиасы триммера: #/trimmer… → канонический #/trim… */
export function installLegacyAlias() {
  const fix = () => {
    const h = location.hash || '';
    if (!/^#\/trimmer(\/|\?|$)/.test(h)) return;
    const canonical = '#/trim' + h.slice('#/trimmer'.length);
    console.log('[PlayerScreen] legacy-роут триммера →', canonical);
    try { location.replace(canonical); }
    catch (e) { console.warn('[PlayerScreen] alias replace', e && e.message); }
  };
  window.addEventListener('hashchange', fix);
  fix();
}

/**
 * @param {Object} ctx контекст роутера ({params, query, path})
 * @returns {{routeTrack:Object|null, kind:string, activeTrack:Function, syncRoute:Function}}
 */
export function createDeepLink(ctx) {
  const info = resolveTrackInfo(ctx);
  const routeTrack = info.track;
  const liveId = cmd.state().currentId;
  const liveTrack = liveId ? cmd.trackOf(liveId) : null;
  const kind = router.navKind();
  const restored = kind === 'back' || kind === 'forward';

  /* Свой deep-link, который мы запустили при входе (web-ветка плеера
     ставит currentId после await — адрес и инфо не должны перетереться). */
  let deepLinkPending = null, deepLinkAt = 0;

  if (routeTrack && routeTrack.id !== liveId) {
    if (restored && liveTrack && !info.viaLineage) {
      /* Возврат по истории к живому плееру: прямой id устарел,
         играющий трек не перехватываем — адрес приведёт syncRoute. */
      console.log('[PlayerScreen] возврат к живому плееру: в URL', routeTrack.id, '· играет', liveId);
    } else {
      if (info.viaLineage) {
        console.log('[PlayerScreen] маршрут после переименования:', info.requestedId, '→', routeTrack.id);
      } else {
        console.log('[PlayerScreen] deep-link → трек', routeTrack.id, '(' + kind + ')');
      }
      deepLinkPending = routeTrack.id;
      deepLinkAt = Date.now();
      cmd.playTrack(routeTrack.id);
    }
  } else if (!routeTrack && info.requestedId) {
    /* id не резолвится даже по преемственности. Живой плеер важнее
       пустого экрана: покажем то, что играет, и приведём адрес. */
    console.warn('[PlayerScreen] id маршрута не найден:', info.requestedId,
      liveTrack ? '· показываю играющий трек' : '· плеер пуст');
  }

  /* Что показываем: свой deep-link → живой плеер → трек маршрута. */
  function activeTrack() {
    if (deepLinkPending) {
      const want = cmd.trackOf(deepLinkPending);
      if (want && Date.now() - deepLinkAt < DEEPLINK_GRACE_MS) return want;
      deepLinkPending = null;
    }
    return cmd.trackOf(cmd.state().currentId) || routeTrack || null;
  }

  /* ---------- URL идёт за живым треком ----------
     Без этого Back из профиля/альбома/редактора возвращал на
     устаревший #/track/:id. replaceSilent не перемонтирует экран. */
  function syncRoute(id) {
    if (!id) return;
    if (deepLinkPending) {
      if (id === deepLinkPending) deepLinkPending = null;
      else if (Date.now() - deepLinkAt < DEEPLINK_GRACE_MS) return;  // ждём свой id
      else deepLinkPending = null;                                   // не доехал — доверяем Store
    }
    const path = router.current() || '';
    if (path !== '/player' && !path.startsWith('/track/')) return;
    const want = '/track/' + encodeURIComponent(id);
    if (path === want) return;
    router.replaceSilent(want);
  }

  return { routeTrack, kind, activeTrack, syncRoute };
}

export default { createDeepLink, installLegacyAlias };