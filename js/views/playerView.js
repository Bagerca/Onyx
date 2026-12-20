// js/views/playerView.js
/* ============================================================
ONYX · Экран «Сейчас играет» — оркестратор.
УНИФИКАЦИЯ: deep-link → utils/resolveTrack.js (общий с editor/trim);
«Назад» → router.back('/library').
· год выпуска НЕ выводится на экране плеера — в чипах только
альбом и жанр (год остаётся в редакторе/деталях/health);
· имена авторов и фитующих кликабельны: creditsHtml(tr,{link:true})
рендерит кнопки [data-artist], делегированный клик открывает
профиль исполнителя (#/artists/:key).
ЗАГОЛОВОК: ведёт player/title.js — одна строка, длинный хвост
растворяется в градиенте только при реальном переполнении.
КОНТУРНЫЙ ПУЛЬС: components/coverPulse.js (дуги по контуру +
свечение и «дыхание» обложки от баса).
АДАПТИВНАЯ ТЕМА (Onyx Adaptive): акцент экрана = цвет ТЕКУЩЕГО
трека, скоуп-переменные на .pv-root через accentPalette; шторка
очереди (top-layer, ВНЕ .pv-root) получает палитру отдельно.

ФИКС «BACK ИЗ РЕДАКТОРА ПОКАЗЫВАЕТ „ОТКРОЙТЕ БИБЛИОТЕКУ“»:
переименование файла меняет id трека, а запись истории остаётся
со СТАРЫМ #/track/:id (History API не правит чужие записи;
редактор заменяет только свою запись /editor/новый). Back
попадал на мёртвый маршрут, resolveTrack давал null, и экран
сваливался в пустое состояние. Теперь:
· resolveTrackInfo доводит устаревший id до живого через
  utils/trackLineage (viaLineage=true) — это ТОТ ЖЕ трек после
  rename, поэтому он показывается и играется, а не подменяется
  живым плеером;
· если id не резолвится вовсе, а плеер жив — показываем живой
  трек и приводим адрес, а не пустой экран;
· пустое состояние остаётся только когда трека нет ни в маршруте,
  ни в плеере — честное «ничего не играет».
АДРЕС ИДЁТ ЗА ЖИВЫМ ТРЕКОМ: router.replaceSilent без
перемонтирования (обложка/пульс/скролл/фокус не сбрасываются),
поэтому Back из профиля/альбома возвращает на тот трек, с
которого ушли. Возврат по истории к ЖИВОМУ прямому id не
перехватывает управление у играющего трека.
ОБЛОЖКА: визуальный субъект = id + coverKey (правка арта у
играющего трека перерисовывает экран без перезахода).

Модули:
player/dom.js        каркас + портал в <body> + нижний инсет
player/adapter.js    команды к components/player.js
player/backdrop.js   кроссфейд запечённого стекла + цвет ауры
player/cover.js      обложка, плейсхолдер, 3D-наклон
components/coverPulse.js  контурный пульс + дыхание обложки
player/title.js      однострочный заголовок + градиентный хвост
player/progress.js   перемотка: drag/клавиатура/досчётка
player/transport.js  play/prev/next/shuffle/repeat + громкость
player/actions.js    Теги / Обрезать
player/queueSheet.js очередь воспроизведения
Плюс: плавная полоса хотбара (components/miniProgress.js).
============================================================ */
import store from '../store.js';
import router from '../router.js';
import collectionService from '../services/collectionService.js';
import trackColorService from '../services/trackColorService.js';
import { creditsHtml, creditsText } from '../utils/credits.js';
import { esc } from '../utils/helpers.js';
import { resolveTrackInfo } from '../utils/resolveTrack.js';
import { buildPalette, applyAccentVars } from '../utils/accentPalette.js';
import { ADAPTIVE_THEME_ID } from '../themes.js';
import { toast } from '../components/modal.js';
import { t } from '../utils/strings.js';
import { initMiniProgress } from '../components/miniProgress.js';
import { createCoverPulse } from '../components/coverPulse.js';
import { buildScreen, buildEmpty, mountPortal, bindBottomInset } from './player/dom.js';
import { createBackdrop } from './player/backdrop.js';
import { createCover } from './player/cover.js';
import { createTitle } from './player/title.js';
import { createProgress } from './player/progress.js';
import { createTransport } from './player/transport.js';
import { createActions } from './player/actions.js';
import { openQueueSheet } from './player/queueSheet.js';
import * as cmd from './player/adapter.js';

/* Сколько ждём свой deep-link, прежде чем снова доверять URL-синку. */
const DEEPLINK_GRACE_MS = 5000;

/* - Legacy-алиасы триммера: #/trimmer… → канонический #/trim… - */
function fixLegacyHash() {
  const h = location.hash || '';
  if (!/^#\/trimmer(\/|\?|$)/.test(h)) return;
  const canonical = '#/trim' + h.slice('#/trimmer'.length);
  console.log('[PlayerScreen] legacy-роут триммера →', canonical);
  try { location.replace(canonical); }
  catch (e) { console.warn('[PlayerScreen] alias replace', e && e.message); }
}
window.addEventListener('hashchange', fixLegacyHash);
fixLegacyHash();

/* Плавный хотбар — живёт всё время приложения, не только на экране плеера */
try { initMiniProgress(); }
catch (e) { console.warn('[PlayerScreen] miniProgress не стартовал:', e && e.message); }

function goBack() { router.back('/library'); }

export function mount(outlet, ctx) {
  /* Якорь .player-view нужен glass-runtime (utils/backdrop.js). */
  const anchor = document.createElement('section');
  anchor.className = 'view player-view';
  anchor.setAttribute('aria-hidden', 'true');
  outlet.appendChild(anchor);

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

  const current = activeTrack();

  /* - Пустое состояние: трека нет ни в маршруте, ни в плеере - */
  if (!current) {
    const empty = buildEmpty('Откройте библиотеку и запустите любой трек — он появится здесь.');
    const unmount = mountPortal(empty);
    const onBack = () => goBack();
    const onLib = () => router.navigate('/library');
    empty.querySelector('[data-back]').addEventListener('click', onBack);
    const libBtn = empty.querySelector('[data-lib]');
    if (libBtn) libBtn.addEventListener('click', onLib);
    const un = store.subscribe(['player'], () => {
      const id = cmd.state().currentId;
      if (!id) return;
      /* replace: Back не должен возвращать на пустой #/player. */
      router.navigate('/track/' + encodeURIComponent(id), true);
    }, s => [s.player.currentId]);
    console.log('[PlayerScreen] пустое состояние (нет текущего трека)');
    return () => {
      un();
      empty.querySelector('[data-back]').removeEventListener('click', onBack);
      if (libBtn) libBtn.removeEventListener('click', onLib);
      unmount();
      anchor.remove();
    };
  }

  /* - Каркас и ссылки - */
  const root = buildScreen();
  const unmountPortal = mountPortal(root);
  const q = sel => root.querySelector(sel);
  const refs = {
    root,
    bdA: q('[data-bd-a]'), bdB: q('[data-bd-b]'),
    back: q('[data-back]'), queueBtn: q('[data-queue]'), qBadge: q('[data-qbadge]'),
    scroll: q('[data-scroll]'),
    coverWrap: q('[data-cover-wrap]'), cover: q('[data-cover]'),
    coverPh: q('[data-cover-ph]'),
    pulseEl: q('[data-cover-pulse]'), pulse: q('[data-pulse]'),
    title: q('[data-title]'), artist: q('[data-artist]'), tags: q('[data-tags]'),
    progress: q('[data-progress]'), seekWrap: q('[data-seek-wrap]'),
    seek: q('[data-seek]'), bubble: q('[data-bubble]'),
    cur: q('[data-cur]'), dur: q('[data-dur]'),
    play: q('[data-play]'), prev: q('[data-prev]'), next: q('[data-next]'),
    shuffle: q('[data-shuffle]'), repeat: q('[data-repeat]'), repeatOne: q('[data-repeat-one]'),
    mute: q('[data-mute]'), vol: q('[data-vol]'),
    volWrap: q('[data-vol-wrap]'), volPct: q('[data-vol-pct]'),
    actions: q('[data-actions]')
  };

  const unbindBottom = bindBottomInset(root);
  const backdrop = createBackdrop(refs);
  const cover = createCover(refs);
  const pulse = createCoverPulse({ canvas: refs.pulse, cover: refs.cover, pulseEl: refs.pulseEl });
  const title = createTitle(refs.title);
  const progress = createProgress(refs);
  const transport = createTransport(refs);
  const actions = createActions(refs, () => activeTrack());

  /* ---------- Адаптивная тема: акцент трека на скоупе экрана ---------- */
  let accentToken = 0;
  let accentHex = null;
  let accentSig = '';
  const resolvedMode = () => (document.documentElement.dataset.mode === 'light' ? 'light' : 'dark');

  function applyTrackAccent(tr) {
    const st = store.get().settings;
    const mode = resolvedMode();
    const sig = tr
      ? `${tr.id}|${tr.coverKey || ''}|${st.theme}|${mode}`
      : `none|${st.theme}|${mode}`;
    if (sig === accentSig) return;
    accentSig = sig;
    const mine = ++accentToken;
    if (!tr || st.theme !== ADAPTIVE_THEME_ID) {
      accentHex = null;
      applyAccentVars(root, null);   // Onyx Green / нет трека — снимаем скоуп
      return;
    }
    /* Мгновенно — сохранённый цвет (без flash нейтральным), затем
       ленивый авто-расчёт: обложка могла смениться после записи JSON. */
    const cached = trackColorService.getColor(tr);
    accentHex = cached;
    applyAccentVars(root, cached ? buildPalette(cached, mode) : null);
    trackColorService.ensureColor(tr).then(hex => {
      if (mine !== accentToken) return;          // трек/тема сменились пока считали
      if (hex === accentHex) return;
      accentHex = hex;
      applyAccentVars(root, hex ? buildPalette(hex, resolvedMode()) : null);
      if (hex) console.log('[PlayerScreen] акцент трека:', tr.name, hex);
    }).catch(e => console.warn('[PlayerScreen] цвет трека:', e && e.message));
  }

  /* Тема/режим меняются на <html>: ловим и настройки, и системный
     переворот (applyTheme пишет dataset без изменения settings.mode). */
  let accentMo = null;
  try {
    accentMo = new MutationObserver(() => applyTrackAccent(activeTrack()));
    accentMo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode', 'data-theme'] });
  } catch (e) { console.warn('[PlayerScreen] accent observer:', e && e.message); }

  /* Ручной цвет / массовый подбор / перезагрузка JSON. */
  const onTrackColor = e => {
    const id = e.detail && e.detail.id;
    const tr = activeTrack();
    if (id && tr && id !== tr.id) return;
    accentSig = '';
    applyTrackAccent(tr);
  };
  window.addEventListener('onyx:trackcolor', onTrackColor);

  /* - Шапка - */
  const onBack = () => goBack();
  refs.back.addEventListener('click', onBack);

  const onQueue = () => {
    try {
      const p = cmd.state();
      const ids = (p.queue && p.queue.length) ? p.queue : (p.currentId ? [p.currentId] : []);
      const tracks = ids.map(id => cmd.trackOf(id)).filter(Boolean);
      const sheet = openQueueSheet({
        tracks,
        currentId: p.currentId,
        onPick: id => cmd.playTrack(id),
        onClear: () => cmd.clearQueue()
      });
      /* <dialog> живёт в top-layer ВНЕ .pv-root — наследования скоупа
         нет, поэтому палитра ставится на корень шторки отдельно. */
      if (sheet && sheet.el && accentHex && store.get().settings.theme === ADAPTIVE_THEME_ID) {
        applyAccentVars(sheet.el, buildPalette(accentHex, resolvedMode()));
      }
    } catch (e) {
      console.warn('[PlayerScreen] очередь не открылась:', e && e.message);
      toast('Не удалось открыть очередь', 'warning');
    }
  };
  refs.queueBtn.addEventListener('click', onQueue);

  /* - Кликабельные имена авторов → профиль исполнителя - */
  const onArtistClick = e => {
    const btn = e.target.closest('[data-artist]');
    if (!btn || !refs.artist.contains(btn)) return;
    e.stopPropagation();
    const key = btn.dataset.artist;
    if (!key) return;
    const g = collectionService.artistByKey(key);
    if (!g) {
      console.warn('[PlayerScreen] профиль исполнителя не найден:', key);
      toast(t('artists.notFound'), 'warning');
      return;
    }
    console.log('[PlayerScreen] артист →', g.key);
    router.navigate('/artists/' + encodeURIComponent(g.key));
  };
  refs.artist.addEventListener('click', onArtistClick);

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

  /* - Инфо о треке - */
  let shownId = null, shownCoverKey = null;
  function refreshTrack() {
    const tr = activeTrack();
    if (!tr) return;
    syncRoute(tr.id);
    /* Субъект картинки = трек + версия обложки: правка арта у
       играющего трека обязана перерисовать экран без перезахода. */
    const coverKey = tr.coverKey || '';
    if (tr.id !== shownId || coverKey !== shownCoverKey) {
      if (tr.id !== shownId) console.log('[PlayerScreen] трек →', tr.name);
      else console.log('[PlayerScreen] обложка трека обновлена →', tr.name);
      shownId = tr.id;
      shownCoverKey = coverKey;
      backdrop.update(tr);
      cover.update(tr);
    }
    applyTrackAccent(tr);
    title.set(tr.title || tr.name || '');
    refs.artist.innerHTML = creditsHtml(tr, { link: true });
    refs.artist.title = creditsText(tr);
    /* Год выпуска на экране плеера не показываем — только альбом и жанр. */
    refs.tags.innerHTML = [tr.album, tr.genre]
      .filter(Boolean)
      .map(c => `<span class="pv-tag">${esc(c)}</span>`)
      .join('');
    const n = (cmd.state().queue || []).length;
    refs.qBadge.hidden = n === 0;
    refs.qBadge.textContent = n > 99 ? '99+' : String(n);
    /* Теги могли изменить высоту строки инфо — перепроверяем хвост. */
    title.refresh();
  }

  const un1 = store.subscribe(['player', 'library'], refreshTrack,
    s => [s.player.currentId, s.player.queue, s.library.tracks]);
  refreshTrack();

  /* Space — play/pause, когда фокус не на контроле */
  const onKey = e => {
    if (e.code !== 'Space') return;
    const tag = e.target && e.target.tagName;
    if (/^(INPUT|BUTTON|TEXTAREA|SELECT)$/.test(tag || '')) return;
    e.preventDefault();
    cmd.toggle();
  };
  root.addEventListener('keydown', onKey);
  requestAnimationFrame(() => { try { root.focus({ preventScroll: true }); } catch { /* noop */ } });

  console.log('[PlayerScreen] экран открыт:', shownId, '· вход:', kind);

  return () => {
    un1();
    accentToken++;
    if (accentMo) { try { accentMo.disconnect(); } catch (_) { /* noop */ } accentMo = null; }
    window.removeEventListener('onyx:trackcolor', onTrackColor);
    applyAccentVars(root, null);   // скоуп снят до сноса портала
    root.removeEventListener('keydown', onKey);
    refs.back.removeEventListener('click', onBack);
    refs.queueBtn.removeEventListener('click', onQueue);
    refs.artist.removeEventListener('click', onArtistClick);
    actions.destroy();
    transport.destroy();
    progress.destroy();
    title.destroy();
    pulse.destroy();
    cover.destroy();
    backdrop.destroy();
    unbindBottom();
    unmountPortal();
    anchor.remove();
    console.log('[PlayerScreen] экран закрыт, ресурсы освобождены');
  };
}