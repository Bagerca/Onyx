// js/components/miniPlayer.js
/* ============================================================
ONYX · Мини-плеер (хотбар) — разметка и поведение одним модулем.
Вынесено из app.js: раньше ~200 строк жили в точке входа и не
имели очистки. Теперь у компонента есть destroy() со снятием
всех window-слушателей и таймеров.
· Полосу прогресса НЕ трогаем: единственный владелец —
components/miniProgress.js (общие PlaybackClock).
· Иконки не перепарсиваются на тик позиции; подписка с селектором.
· Свайп в любую сторону = выключить трек, тост с «Отменить».
Квадратная кнопка-прицел [data-mini-locate] между meta и play —
«найти играющий трек в текущем списке» (locateService).

ФИКС «В РЕДАКТОРЕ ТРЕК ИГРАЕТ, А ХОТБАРА НЕТ»:
раньше isTaskScreen() прятал мини-плеер на ВСЕХ экранах-задачах
(/track, /player, /editor, /trim). На экране плеера это верно —
там есть сам плеер. Но редактор и триммер своего транспорта не
имеют: музыка играла, а поставить паузу было нечем. Теперь
хотбар скрывается ТОЛЬКО на полном плеере.

ПАНЕЛЬ ДЕЙСТВИЙ НЕ ПЕРЕКРЫВАЕТСЯ.
Липкая нижняя панель экрана (Сохранить в редакторе) помечается
атрибутом data-taskbar. Хотбар — единственный владелец переменной
--taskbar-h: он находит панель, замеряет её высоту один раз при
входе на экран и следит ResizeObserver'ом (высота меняется, когда
появляется строка стадии/прогресс). CSS поднимает хотбар на эту
величину (shell.css), а --mini-inset сообщает экрану, сколько
места резервировать в прокрутке. Порядок снизу вверх:
таб-бар → панель действий → хотбар → контент.
Замер НЕ выполняется на каждое уведомление Store: в стабильном
состоянии это только проверка isConnected, без forced layout.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import player from './player.js';
import tagService from '../services/tagService.js';
import locateService from '../services/locateService.js';
import { toast } from './modal.js';
import { icon } from '../utils/icons.js';
import { $, esc, clamp } from '../utils/helpers.js';
import { creditsHtml, creditsText } from '../utils/credits.js';
import { t } from '../utils/strings.js';

const DRAG_START_PX = 10;
const TASKBAR_SEL = '[data-taskbar]';

/** Разметка хотбара. Владелец вставляет её в оболочку. */
export function miniPlayerHtml() {
  return `
<div class="miniplayer hidden" data-mini role="button" tabindex="0" aria-label="${esc(t('player.nowPlaying'))}">
<div class="mini-dismiss" data-mini-dismiss aria-hidden="true"><span class="mini-dismiss-ic" data-dismiss-ic>${icon('close')}</span><span>${esc(t('player.dismissHint'))}</span></div>
<i class="mini-progress" data-mini-progress></i>
<div class="mini-cover" data-mini-cover>${icon('music')}</div>
<div class="mini-meta"><div class="mini-title" data-mini-title></div><div class="mini-artist" data-mini-artist></div></div>
<button class="icon-btn" data-mini-locate aria-label="${esc(t('player.locate'))}" title="${esc(t('player.locate'))}">${icon('locate')}</button>
<button class="icon-btn" data-mini-play aria-label="play/pause">${icon('play')}</button>
<button class="icon-btn" data-mini-next aria-label="next">${icon('next')}</button>
</div>`;
}

export function createMiniPlayer(shell) {
  const mini = $('[data-mini]', shell);
  if (!mini) {
    console.warn('[Mini] контейнер [data-mini] не найден — компонент не смонтирован');
    return { destroy() {} };
  }

  const refs = {
    cover: $('[data-mini-cover]', shell),
    title: $('[data-mini-title]', shell),
    artist: $('[data-mini-artist]', shell),
    locate: $('[data-mini-locate]', shell),
    play: $('[data-mini-play]', shell),
    next: $('[data-mini-next]', shell),
    dismissIc: $('[data-dismiss-ic]', shell),
  };

  let alive = true;
  let shownId = null, currentPath = router.current();
  let drag = null, suppressClick = false, dismissing = false, lastArmed = false;
  let lastPlaying = null;
  const timers = new Set();

  /* Липкая панель текущего экрана: подъём хотбара над ней. */
  let taskbarEl = null, taskbarRO = null, taskbarH = -1;

  /* Таймеры живут в реестре: destroy гасит их, а не оставляет висеть. */
  function later(fn, ms) {
    const id = setTimeout(() => {
      timers.delete(id);
      if (!alive) return;
      try { fn(); } catch (e) { console.error('[Mini] timer', e); }
    }, ms);
    timers.add(id);
    return id;
  }

  function publishTaskbar(h) {
    const v = Math.max(0, Math.round(Number(h) || 0));
    if (v === taskbarH) return;
    taskbarH = v;
    document.documentElement.style.setProperty('--taskbar-h', v + 'px');
  }

  /* Один замер на панель; дальше размеры ведёт ResizeObserver. */
  function measureTaskbar() {
    if (!alive) return;
    publishTaskbar(taskbarEl ? (taskbarEl.offsetHeight || 0) : 0);
  }

  function dropTaskbarObserver() {
    if (taskbarRO) { try { taskbarRO.disconnect(); } catch (_) { /* noop */ } taskbarRO = null; }
  }

  function syncTaskbar() {
    /* Стабильное состояние: дешёвая проверка без forced layout. */
    if (taskbarEl && taskbarEl.isConnected) return;
    dropTaskbarObserver();
    taskbarEl = document.querySelector(TASKBAR_SEL);
    if (taskbarEl) {
      try {
        if ('ResizeObserver' in window) {
          taskbarRO = new ResizeObserver(measureTaskbar);
          taskbarRO.observe(taskbarEl);
        }
      } catch (e) { console.warn('[Mini] taskbar observer', e && e.message); }
      console.log('[Mini] липкая панель экрана найдена — хотбар поднят над ней');
    }
    measureTaskbar();
  }

  /* Полный плеер имеет собственный транспорт — хотбар там лишний.
     Редактор/триммер/списки: хотбар нужен, музыка-то играет. */
  const isPlayerScreen = () =>
    currentPath === '/player' || currentPath.startsWith('/track');

  function applyVisibility() {
    syncTaskbar();
    const tr = store.get().player.currentId && store.findTrack(store.get().player.currentId);
    const show = !!tr && !isPlayerScreen();
    mini.classList.toggle('hidden', !show);
    document.documentElement.style.setProperty('--mini-inset', show ? 'calc(var(--mini-h) + var(--space-3))' : '0px');
  }

  function setArmed(armed) {
    if (armed === lastArmed) return;
    lastArmed = armed;
    mini.classList.toggle('is-armed', armed);
    refs.dismissIc.innerHTML = icon(armed ? 'trash' : 'close');
  }

  function clearSwipe() {
    if (mini.style.transform || mini.style.opacity) { mini.style.transform = ''; mini.style.opacity = ''; }
    if (mini.style.getPropertyValue('--swipe')) mini.style.removeProperty('--swipe');
    mini.classList.remove('is-armed');
    if (lastArmed) { lastArmed = false; refs.dismissIc.innerHTML = icon('close'); }
  }

  function resetStyles() { clearSwipe(); mini.classList.remove('is-dragging'); }

  function paint() {
    if (!alive) return;
    const p = store.get().player;
    const tr = p.currentId && store.findTrack(p.currentId);
    applyVisibility();
    if (!tr) { shownId = null; return; }
    if (shownId !== tr.id) {
      shownId = tr.id;
      refs.title.textContent = tr.title;
      refs.artist.innerHTML = creditsHtml(tr);
      refs.artist.title = creditsText(tr);
      refs.cover.innerHTML = icon('music');
      tagService.ensureCover(tr).then(url => {
        if (alive && url && shownId === tr.id) refs.cover.innerHTML = `<img src="${url}" alt="">`;
      }).catch(e => console.warn('[Mini] обложка', e && e.message));
    }
    if (p.playing !== lastPlaying) {
      lastPlaying = p.playing;
      refs.play.innerHTML = icon(p.playing ? 'pause' : 'play');
    }
    if (!drag && !dismissing) clearSwipe();
  }

  function dismiss(dir) {
    if (dismissing) return;
    dismissing = true;
    console.log('[Mini] dismiss swipe →', dir > 0 ? 'right' : 'left');
    const snap = { ...store.get().player };
    const w = mini.offsetWidth || 320;
    mini.style.setProperty('--swipe', '1');
    mini.classList.add('is-armed');
    mini.style.transition = 'transform 190ms var(--ease), opacity 190ms var(--ease)';
    requestAnimationFrame(() => {
      if (!alive) return;
      mini.style.transform = `translate3d(${dir * (w + 80)}px,0,0)`;
      mini.style.opacity = '0';
    });
    later(() => {
      player.stopAll();
      mini.style.transition = '';
      resetStyles(); dismissing = false; shownId = null; lastPlaying = null; paint();
      toast(t('player.dismissed'), 'info', 6000, {
        label: t('toast.undo'),
        onClick: () => {
          if (!snap.currentId || !store.findTrack(snap.currentId)) return;
          store.setPlayer({ queue: (snap.queue || []).filter(id => store.findTrack(id)), repeat: snap.repeat || 'off', shuffle: !!snap.shuffle });
          player.playTrack(snap.currentId, { autoplay: snap.playing, position: snap.position || 0 });
        }
      });
    }, 200);
  }

  /* ---------- свайп ---------- */
  const onPointerDown = e => {
    if (dismissing || e.button !== 0) return;
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: performance.now(), dx: 0, dy: 0, w: mini.offsetWidth || 320, active: false };
  };

  const onPointerMove = e => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.dx = e.clientX - drag.x0;
    drag.dy = e.clientY - drag.y0;
    if (!drag.active) {
      const ax = Math.abs(drag.dx), ay = Math.abs(drag.dy);
      if (ax > DRAG_START_PX && ax > ay) {
        drag.active = true;
        mini.classList.add('is-dragging');
        mini.style.transition = 'none';
        try { mini.setPointerCapture(e.pointerId); } catch { /* noop */ }
      } else if (ay > DRAG_START_PX * 1.5 && ay >= ax) { drag = null; return; }
      else return;
    }
    const p = clamp(Math.abs(drag.dx) / (drag.w * 0.4), 0, 1);
    mini.style.transform = `translate3d(${drag.dx}px,0,0)`;
    mini.style.opacity = String(1 - p * 0.35);
    mini.style.setProperty('--swipe', p.toFixed(3));
    setArmed(Math.abs(drag.dx) > drag.w * 0.35);
  };

  const endDrag = e => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    const wasActive = drag.active;
    const dx = drag.dx, dt = Math.max(1, performance.now() - drag.t0), v = dx / dt, w = drag.w;
    const cancelled = e && e.type === 'pointercancel';
    drag = null;
    if (!wasActive) { resetStyles(); return; }
    mini.classList.remove('is-dragging');
    mini.style.transition = 'transform 200ms var(--ease), opacity 200ms var(--ease)';
    const should = !cancelled && (Math.abs(dx) > w * 0.35 || (Math.abs(dx) > 24 && Math.abs(v) > 0.55));
    if (should) dismiss(dx >= 0 ? 1 : -1);
    else { clearSwipe(); later(() => { mini.style.transition = ''; }, 210); }
    suppressClick = true;
    later(() => { suppressClick = false; }, 350);
  };

  /* ---------- клики и клавиатура ---------- */
  const onClick = e => {
    if (e.target.closest('[data-mini-play], [data-mini-next], [data-mini-locate]')) return;
    if (suppressClick) { e.preventDefault(); e.stopPropagation(); return; }
    const id = store.get().player.currentId;
    if (id) router.navigate('/track/' + id);
  };
  const onPlayClick = e => { e.stopPropagation(); if (!suppressClick) player.playPause(); };
  const onNextClick = e => { e.stopPropagation(); if (!suppressClick) player.next(); };

  /* Поиск играющего трека в текущем списке; вне списка — в библиотеку. */
  const onLocateClick = e => {
    e.stopPropagation();
    if (suppressClick || dismissing) return;
    try { locateService.locateCurrent(); }
    catch (err) { console.error('[Mini] locate', err); }
  };

  const onKeydown = e => {
    if (e.key !== 'Enter') return;
    const id = store.get().player.currentId;
    if (id) router.navigate('/track/' + id);
  };

  const onRoute = e => { currentPath = e.detail.path; applyVisibility(); };

  mini.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  mini.addEventListener('click', onClick);
  if (refs.locate) refs.locate.addEventListener('click', onLocateClick);
  refs.play.addEventListener('click', onPlayClick);
  refs.next.addEventListener('click', onNextClick);
  mini.addEventListener('keydown', onKeydown);
  window.addEventListener('onyx:route', onRoute);

  const un = store.subscribe(['player', 'library'], paint,
    s => [s.player.currentId, s.player.playing, s.library.tracks]);

  paint();
  console.log('[Mini] хотбар смонтирован (виден вне полного плеера, поднят над панелью действий)');

  // TODO: Future Enhancement — long-press на обложке = меню трека (trackMenu).
  return {
    el: mini,
    refresh: paint,
    destroy() {
      alive = false;
      for (const id of timers) clearTimeout(id);
      timers.clear();
      un();
      dropTaskbarObserver();
      taskbarEl = null;
      taskbarH = -1;
      mini.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
      mini.removeEventListener('click', onClick);
      if (refs.locate) refs.locate.removeEventListener('click', onLocateClick);
      refs.play.removeEventListener('click', onPlayClick);
      refs.next.removeEventListener('click', onNextClick);
      mini.removeEventListener('keydown', onKeydown);
      window.removeEventListener('onyx:route', onRoute);
      resetStyles();
      document.documentElement.style.removeProperty('--mini-inset');
      document.documentElement.style.removeProperty('--taskbar-h');
      console.log('[Mini] хотбар размонтирован');
    },
  };
}

export default { miniPlayerHtml, createMiniPlayer };