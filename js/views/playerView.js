// js/views/playerView.js
/* ============================================================
   ONYX · Экран «Сейчас играет» — оркестратор.
   Модули:
     player/dom.js        каркас + портал в <body> + нижний инсет
     player/adapter.js    команды к components/player.js
     player/backdrop.js   кроссфейд запечённого стекла + цвет ауры
     player/cover.js      обложка, плейсхолдер, EQ, 3D-наклон
     player/progress.js   перемотка: drag/клавиатура/досчётка
     player/transport.js  play/prev/next/shuffle/repeat + громкость
     player/actions.js    Теги / Обрезать
     player/queueSheet.js очередь воспроизведения
   Плюс: плавная полоса хотбара (components/miniProgress.js) —
   модуль грузится статическим импортом из app.js, поэтому
   инициализируется на старте, раньше первого тика позиции.
   // TODO: Future Enhancement — перенести вызов initMiniProgress()
   в buildShell(app.js), когда оболочка получит официальный хук.
   ============================================================ */
import store from '../store.js';
import router from '../router.js';
import { creditsHtml, creditsText } from '../utils/credits.js';
import { esc } from '../utils/helpers.js';
import { toast } from '../components/modal.js';
import { initMiniProgress } from '../components/miniProgress.js';
import { buildScreen, buildEmpty, mountPortal, bindBottomInset } from './player/dom.js';
import { createBackdrop } from './player/backdrop.js';
import { createCover } from './player/cover.js';
import { createProgress } from './player/progress.js';
import { createTransport } from './player/transport.js';
import { createActions } from './player/actions.js';
import { openQueueSheet } from './player/queueSheet.js';
import * as cmd from './player/adapter.js';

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

function resolveRouteTrack(ctx) {
  const id = ctx && ctx.params && ctx.params.id;
  if (id && store.findTrack(id)) return store.findTrack(id);
  const file = ctx && ctx.query && ctx.query.file;
  if (file) {
    const list = (store.get().library && store.get().library.tracks) || [];
    return list.find(tr => tr.name === file || tr.path === file) || null;
  }
  return null;
}

function goBack() {
  if (history.length > 1) history.back();
  else router.navigate('/library');
}

export function mount(outlet, ctx) {
  /* Якорь .player-view нужен glass-runtime (utils/backdrop.js). */
  const anchor = document.createElement('section');
  anchor.className = 'view player-view';
  anchor.setAttribute('aria-hidden', 'true');
  outlet.appendChild(anchor);

  const routeTrack = resolveRouteTrack(ctx);
  if (routeTrack && routeTrack.id !== cmd.state().currentId) {
    console.log('[PlayerScreen] deep-link → трек', routeTrack.id);
    cmd.playTrack(routeTrack.id);
  }

  const current = cmd.trackOf(cmd.state().currentId) || routeTrack;

  /* - Пустое состояние - */
  if (!current) {
    const empty = buildEmpty('Откройте библиотеку и запустите любой трек — он появится здесь.');
    const unmount = mountPortal(empty);
    const onBack = () => goBack();
    const onLib = () => router.navigate('/library');
    empty.querySelector('[data-back]').addEventListener('click', onBack);
    const libBtn = empty.querySelector('[data-lib]');
    if (libBtn) libBtn.addEventListener('click', onLib);
    const un = store.subscribe(['player'], () => {
      if (cmd.state().currentId) router.navigate('/track/' + cmd.state().currentId);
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
    coverPh: q('[data-cover-ph]'), eq: q('[data-eq]'),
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
  const progress = createProgress(refs);
  const transport = createTransport(refs);
  const actions = createActions(refs, () => cmd.trackOf(cmd.state().currentId));

  /* - Шапка - */
  const onBack = () => goBack();
  refs.back.addEventListener('click', onBack);

  const onQueue = () => {
    try {
      const p = cmd.state();
      const ids = (p.queue && p.queue.length) ? p.queue : (p.currentId ? [p.currentId] : []);
      const tracks = ids.map(id => cmd.trackOf(id)).filter(Boolean);
      openQueueSheet({
        tracks,
        currentId: p.currentId,
        onPick: id => cmd.playTrack(id),
        onClear: () => cmd.clearQueue()
      });
    } catch (e) {
      console.warn('[PlayerScreen] очередь не открылась:', e && e.message);
      toast('Не удалось открыть очередь', 'warning');
    }
  };
  refs.queueBtn.addEventListener('click', onQueue);

  /* - Инфо о треке - */
  let shownId = null;
  function refreshTrack() {
    const tr = cmd.trackOf(cmd.state().currentId);
    if (!tr) return;
    if (tr.id !== shownId) {
      shownId = tr.id;
      backdrop.update(tr);
      cover.update(tr);
    }
    refs.title.textContent = tr.title || tr.name || '';
    refs.artist.innerHTML = creditsHtml(tr);
    refs.artist.title = creditsText(tr);
    refs.tags.innerHTML = [tr.album, tr.year, tr.genre]
      .filter(Boolean)
      .map(c => `<span class="pv-tag">${esc(c)}</span>`)
      .join('');
    const n = (cmd.state().queue || []).length;
    refs.qBadge.hidden = n === 0;
    refs.qBadge.textContent = n > 99 ? '99+' : String(n);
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

  console.log('[PlayerScreen] экран открыт:', shownId);

  return () => {
    un1();
    root.removeEventListener('keydown', onKey);
    refs.back.removeEventListener('click', onBack);
    refs.queueBtn.removeEventListener('click', onQueue);
    actions.destroy();
    transport.destroy();
    progress.destroy();
    cover.destroy();
    backdrop.destroy();
    unbindBottom();
    unmountPortal();
    anchor.remove();
    console.log('[PlayerScreen] экран закрыт, ресурсы освобождены');
  };
}