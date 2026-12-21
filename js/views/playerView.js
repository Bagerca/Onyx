// js/views/playerView.js
/* ============================================================
ONYX · Экран «Сейчас играет» — ОРКЕСТРАТОР.
ИЗМЕНЕНО (рефакторинг, партия C · шов 4): резолв маршрута,
grace-окно своего deep-link, legacy-алиас триммера и syncRoute
переехали в player/deepLink.js; покраска инфо-блока (заголовок,
авторство, чипы, бейдж очереди) — в player/info.js. Здесь
остались вызовы link.activeTrack / link.syncRoute / info.paint —
публичный контракт экрана (mount) не изменился.
УНИФИКАЦИЯ: deep-link → utils/resolveTrack.js (общий с editor/trim);
«Назад» → router.back('/library').
· год выпуска НЕ выводится на экране плеера — в чипах только
  альбом и жанр (год остаётся в редакторе/деталях/health);
· имена авторов и фитующих кликабельны: creditsHtml(tr,{link:true})
  рендерит кнопки [data-artist], делегированный клик открывает
  профиль исполнителя (#/artists/:key).
ЗАГОЛОВОК: ведёт player/title.js (владелец — player/info.js) —
одна строка, длинный хвост растворяется в градиенте только при
реальном переполнении.
КОНТУРНЫЙ ПУЛЬС: components/coverPulse.js (дуги по контуру +
свечение и «дыхание» обложки от баса).
АДАПТИВНАЯ ТЕМА (Onyx Adaptive): акцент экрана = цвет ТЕКУЩЕГО
трека, скоуп-переменные на .pv-root через accentPalette; шторка
очереди (top-layer, ВНЕ .pv-root) получает палитру отдельно.
ИЗМЕНЕНО (декомпозиция, партия D): локальные accentToken/accentSig/
accentHex/applyTrackAccent/accentMo заменены ОБЩИМ
components/screenAccent.js — тем же, что у альбома и профиля.
Поведение сохранено 1:1 через три опции контроллера:
· resolveSync — мгновенная покраска сохранённым цветом из RAM
  (без flash нейтральным), затем ленивый авто-расчёт;
· sigOf — мемо «id + coverKey + тема + режим»: refreshTrack()
  зовётся на каждый батч тегов, без мемо скоуп писался бы по кругу
  и 'onyx:accent' перезапускал бы пульс обложки;
· hex() — текущий цвет для палитры шторки очереди.
ФИКС «BACK ИЗ РЕДАКТОРА ПОКАЗЫВАЕТ „ОТКРОЙТЕ БИБЛИОТЕКУ“»
(логика в player/deepLink.js):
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
  player/deepLink.js   резолв маршрута, grace-окно, syncRoute, алиас
  player/adapter.js    команды к components/player.js
  player/backdrop.js   кроссфейд запечённого стекла + цвет ауры
  player/cover.js      обложка, плейсхолдер, 3D-наклон
  player/info.js       заголовок/кредиты/чипы/бейдж очереди
  components/coverPulse.js  контурный пульс + дыхание обложки
  components/screenAccent.js  адаптивный акцент скоупа (общий)
  player/progress.js   перемотка: drag/клавиатура/досчётка
  player/transport.js  play/prev/next/shuffle/repeat + громкость
  player/actions.js    Теги / Обрезать
  player/queueSheet.js очередь воспроизведения
Плюс: плавная полоса хотбара (components/miniProgress.js).
ИЗМЕНЕНО (партия U1b-3): локальный resolvedMode() удалён —
единое чтение режима документа themes.currentMode() (сигнатура
акцента и палитра шторки очереди красятся тем же правилом, что
общий контроллер акцента и карточка цвета редактора).
============================================================ */
import store from '../store.js';
import router from '../router.js';
import collectionService from '../services/collectionService.js';
import trackColorService from '../services/trackColorService.js';
import { buildPalette, applyAccentVars } from '../utils/accentPalette.js';
import { ADAPTIVE_THEME_ID, currentMode } from '../themes.js';
import { toast } from '../components/modal.js';
import { t } from '../utils/strings.js';
import { initMiniProgress } from '../components/miniProgress.js';
import { createCoverPulse } from '../components/coverPulse.js';
import { createScreenAccent } from '../components/screenAccent.js';
import { buildScreen, buildEmpty, mountPortal, bindBottomInset } from './player/dom.js';
import { createDeepLink, installLegacyAlias } from './player/deepLink.js';
import { createBackdrop } from './player/backdrop.js';
import { createCover } from './player/cover.js';
import { createInfo } from './player/info.js';
import { createProgress } from './player/progress.js';
import { createTransport } from './player/transport.js';
import { createActions } from './player/actions.js';
import { openQueueSheet } from './player/queueSheet.js';
import * as cmd from './player/adapter.js';

/* Legacy-алиасы триммера (#/trimmer… → #/trim…) — на всё приложение. */
installLegacyAlias();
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
  /* Резолв маршрута + решение «маршрут или живой плеер» + запуск. */
  const link = createDeepLink(ctx);
  const activeTrack = link.activeTrack;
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
    actions: q('[data-actions]'),
  };
  const unbindBottom = bindBottomInset(root);
  const backdrop = createBackdrop(refs);
  const cover = createCover(refs);
  const pulse = createCoverPulse({ canvas: refs.pulse, cover: refs.cover, pulseEl: refs.pulseEl });
  const info = createInfo({ refs });
  const progress = createProgress(refs);
  const transport = createTransport(refs);
  const actions = createActions(refs, () => activeTrack());
  /* ---------- Адаптивная тема: общий контроллер акцента ----------
     resolveSync — сохранённый цвет мгновенно (без flash),
     resolve     — ленивый авто-расчёт из обложки,
     sigOf       — id + coverKey + тема + режим (мемо повторов). */
  const accent = createScreenAccent({
    root,
    getSubject: () => activeTrack(),
    sigOf: tr => {
      const st = store.get().settings;
      const mode = currentMode();
      return tr
        ? `${tr.id}|${tr.coverKey || ''}|${st.theme}|${mode}`
        : `none|${st.theme}|${mode}`;
    },
    resolveSync: tr => {
      const hex = trackColorService.getColor(tr);
      return hex ? { hex } : null;
    },
    resolve: async (tr, isStale) => {
      const hex = await trackColorService.ensureColor(tr);
      if (isStale()) return null;
      if (hex && hex !== accent.hex()) console.log('[PlayerScreen] акцент трека:', tr.name, hex);
      return hex ? { hex } : null;
    },
  });
  /* Ручной цвет / массовый подбор / перезагрузка JSON. */
  const onTrackColor = e => {
    const id = e.detail && e.detail.id;
    const tr = activeTrack();
    if (id && tr && id !== tr.id) return;
    accent.refresh();   // сброс мемо + свежий субъект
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
        onClear: () => cmd.clearQueue(),
      });
      /* <dialog> живёт в top-layer ВНЕ .pv-root — наследования скоупа
         нет, поэтому палитра ставится на корень шторки отдельно. */
      const hex = accent.hex();
      if (sheet && sheet.el && hex && store.get().settings.theme === ADAPTIVE_THEME_ID) {
        applyAccentVars(sheet.el, buildPalette(hex, currentMode()));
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
  /* - Инфо о треке - */
  let shownId = null, shownCoverKey = null;
  function refreshTrack() {
    const tr = activeTrack();
    if (!tr) return;
    link.syncRoute(tr.id);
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
    accent.apply(tr);
    info.paint(tr);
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
  console.log('[PlayerScreen] экран открыт:', shownId, '· вход:', link.kind);
  return () => {
    un1();
    window.removeEventListener('onyx:trackcolor', onTrackColor);
    accent.destroy();   // снимает скоуп-переменные и глушит observer
    root.removeEventListener('keydown', onKey);
    refs.back.removeEventListener('click', onBack);
    refs.queueBtn.removeEventListener('click', onQueue);
    refs.artist.removeEventListener('click', onArtistClick);
    actions.destroy();
    transport.destroy();
    progress.destroy();
    info.destroy();
    pulse.destroy();
    cover.destroy();
    backdrop.destroy();
    unbindBottom();
    unmountPortal();
    anchor.remove();
    console.log('[PlayerScreen] экран закрыт, ресурсы освобождены');
  };
}