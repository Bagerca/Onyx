// js/components/miniPlayer.js
/* ============================================================
ONYX · Мини-плеер (хотбар) — ОРКЕСТРАТОР.
ИЗМЕНЕНО (декомпозиция): файл держал разметку, видимость, замер
липкой панели, свайп-жест, dismiss/undo и покраску в одном
замыкании. Теперь он только собирает модули и владеет состоянием:
miniPlayer/dom.js      разметка + refs (классы 1:1)
miniPlayer/taskbar.js  замер [data-taskbar] → --taskbar-h
miniPlayer/swipe.js    жест, взведение, вылет, гашение click
Здесь остались: видимость по маршруту, --mini-inset, покраска
(обложка/название/авторство/play), клики, locate, dismiss + Undo,
подписки и cleanup.
ПОВЕДЕНИЕ НЕ МЕНЯЛОСЬ:
· полосу прогресса НЕ трогаем — единственный владелец
components/miniProgress.js (общие PlaybackClock);
· иконки не перепарсиваются на тик позиции (селектор подписки);
· хотбар скрывается ТОЛЬКО на полном плеере (/player, /track/*):
редактор и триммер своего транспорта не имеют;
· порядок снизу вверх: таб-бар → панель действий → хотбар → контент;
· свайп в любую сторону выключает трек, тост с «Отменить»;
снимок состояния берётся ДО вылета, как в прежней версии;
· кнопка-прицел ищет играющий трек в текущем списке (locateService).
ИЗМЕНЕНО (--mini-inset): переменная пишется ТОЛЬКО при смене
значения — applyVisibility зовётся на каждый батч тегов и каждый
тик плеера, безусловная запись инвалидировала стиль корня по кругу.
ИЗМЕНЕНО (ФИКС «после сохранения тегов хотбар видит только новую
обложку, остальное — лишь после перезапуска трека»):
прежний paint() красил название, авторство И обложку одной веткой
`if (shownId !== tr.id)`. Правка тегов у играющего трека меняет
только поля, а не id; при переименовании id меняется ЕЩЁ РАНЬШЕ
патча (fileService.rename переносит id со СТАРЫМИ тегами, затем
editor/saveFlow присылает upsert с новыми) — в обоих случаях
ветка не срабатывала, и текст оставался от снимка до патча.
Обложка при этом «случайно» обновлялась: асинхронный ensureCover
резолвился уже ПОСЛЕ коммита и читал свежий трек из Store.
Теперь покраска разделена на три независимые сигнатуры:
· metaSig — id + title/name + artist + artists + featured +
  album + albums: любая правка тегов перекрашивает текст сразу;
· coverKey — арт перерисовывается при смене обложки, причём у
  ТОГО ЖЕ трека старая картинка живёт до прихода новой (без
  мигания плейсхолдером), как на большом экране;
· playing — только иконка play/pause.
coverToken гасит устаревшие async-ответы обложки (быстрая смена
трека / повторная замена арта не красит чужой слот).
============================================================ */
import store from '../store.js';
import router from '../router.js';
import player from './player.js';
import tagService from '../services/tagService.js';
import locateService from '../services/locateService.js';
import { toast } from './modal.js';
import { icon } from '../utils/icons.js';
import { creditsHtml, creditsText } from '../utils/credits.js';
import { t } from '../utils/strings.js';
import { miniPlayerHtml, collectMiniRefs } from './miniPlayer/dom.js';
import { createTaskbarMonitor } from './miniPlayer/taskbar.js';
import { createSwipeGesture } from './miniPlayer/swipe.js';

/* Разметка живёт в miniPlayer/dom.js; путь импорта app.js прежний. */
export { miniPlayerHtml };

export function createMiniPlayer(shell) {
  const refs = collectMiniRefs(shell);
  const mini = refs.el;
  if (!mini) {
    console.warn('[Mini] контейнер [data-mini] не найден — компонент не смонтирован');
    return { destroy() {} };
  }

  let alive = true;
  let shownId = null;          // субъект обложки (id трека)
  let lastPlaying = null;
  let lastInset = null;
  let lastMetaSig = '';        // сигнатура текстовых полей
  let lastCoverKey = null;     // версия арта ('' = обложки нет)
  let coverToken = 0;          // токен устаревания async-обложек
  let currentPath = router.current();
  const taskbar = createTaskbarMonitor();

  /* Полный плеер имеет собственный транспорт — хотбар там лишний.
  Редактор/триммер/списки: хотбар нужен, музыка-то играет. */
  const isPlayerScreen = () =>
    currentPath === '/player' || currentPath.startsWith('/track');

  function applyVisibility() {
    taskbar.sync();
    const p = store.get().player;
    const tr = p.currentId && store.findTrack(p.currentId);
    const show = !!tr && !isPlayerScreen();
    mini.classList.toggle('hidden', !show);
    const inset = show ? 'calc(var(--mini-h) + var(--space-3))' : '0px';
    if (inset !== lastInset) {
      lastInset = inset;
      document.documentElement.style.setProperty('--mini-inset', inset);
    }
  }

  /** Сигнатура ВСЕХ текстовых входов хотбара. */
  function metaSigOf(tr) {
    return [
      tr.id,
      tr.title || tr.name || '',
      tr.artist || '',
      (tr.artists || []).join(','),
      (tr.featured || []).join(','),
      tr.album || '',
      (tr.albums || []).join('/'),
    ].join('|');
  }

  /** Трек ушёл/выключен: сбрасываем субъект и гасим async-обложку. */
  function resetSubject() {
    shownId = null;
    lastMetaSig = '';
    lastCoverKey = null;
    coverToken++;
  }

  /* ---------- обложка ----------
  reset=true (новый трек) — сразу плейсхолдер, затем арт.
  reset=false (тот же трек, новый арт) — старая картинка живёт
  до прихода новой: хотбар не мигает пустым квадратом. */
  function paintCover(tr, { reset }) {
    const mine = ++coverToken;
    const id = tr.id;
    const hadKey = !!tr.coverKey;
    if (reset) refs.cover.innerHTML = icon('music');
    tagService.ensureCover(tr).then(url => {
      if (!alive || mine !== coverToken || shownId !== id) return;
      if (url) { refs.cover.innerHTML = `<img src="${url}" alt="">`; return; }
      /* Арта нет вовсе (удалили/не извлёкся) — честный плейсхолдер.
      Временный null при живом coverKey картинку не стирает. */
      if (reset || !hadKey) refs.cover.innerHTML = icon('music');
    }).catch(e => console.warn('[Mini] обложка', e && e.message));
  }

  function paint() {
    if (!alive) return;
    const p = store.get().player;
    const tr = p.currentId && store.findTrack(p.currentId);
    applyVisibility();
    if (!tr) { resetSubject(); return; }

    /* 1) Текст: правка тегов у ТОГО ЖЕ id обязана перекрасить хотбар. */
    const sig = metaSigOf(tr);
    if (sig !== lastMetaSig) {
      const repaint = !!lastMetaSig && shownId === tr.id;
      lastMetaSig = sig;
      refs.title.textContent = tr.title || tr.name || '';
      refs.artist.innerHTML = creditsHtml(tr);
      refs.artist.title = creditsText(tr);
      if (repaint) console.log('[Mini] метаданные трека обновлены:', tr.name);
    }

    /* 2) Арт: смена трека ИЛИ новая версия обложки. */
    const coverKey = tr.coverKey || '';
    if (shownId !== tr.id || coverKey !== lastCoverKey) {
      const newTrack = shownId !== tr.id;
      shownId = tr.id;
      lastCoverKey = coverKey;
      paintCover(tr, { reset: newTrack });
    }

    /* 3) Транспорт: только при реальном переключении. */
    if (p.playing !== lastPlaying) {
      lastPlaying = p.playing;
      refs.play.innerHTML = icon(p.playing ? 'pause' : 'play');
    }
    if (!gesture.dragging && !gesture.dismissing) gesture.reset();
  }

  /* ---------- выключение свайпом + Undo ---------- */
  async function onDismiss(dir) {
    /* Снимок ДО вылета: Undo вернёт ровно ту позицию, что была
    в момент жеста (поведение прежней версии). */
    const snap = { ...store.get().player };
    console.log('[Mini] dismiss swipe →', dir > 0 ? 'right' : 'left');
    await gesture.fling(dir);
    if (!alive) return;
    player.stopAll();
    resetSubject();
    lastPlaying = null;
    paint();
    toast(t('player.dismissed'), 'info', 6000, {
      label: t('toast.undo'),
      onClick: () => {
        if (!snap.currentId || !store.findTrack(snap.currentId)) return;
        store.setPlayer({
          queue: (snap.queue || []).filter(id => store.findTrack(id)),
          repeat: snap.repeat || 'off',
          shuffle: !!snap.shuffle,
        });
        player.playTrack(snap.currentId, { autoplay: snap.playing, position: snap.position || 0 });
      },
    });
  }
  const gesture = createSwipeGesture({ el: mini, dismissIc: refs.dismissIc, onDismiss });

  /* ---------- клики и клавиатура ---------- */
  const onClick = e => {
    if (e.target.closest('[data-mini-play], [data-mini-next], [data-mini-locate]')) return;
    if (gesture.suppressClick) { e.preventDefault(); e.stopPropagation(); return; }
    const id = store.get().player.currentId;
    if (id) router.navigate('/track/' + id);
  };
  const onPlayClick = e => { e.stopPropagation(); if (!gesture.suppressClick) player.playPause(); };
  const onNextClick = e => { e.stopPropagation(); if (!gesture.suppressClick) player.next(); };
  /* Поиск играющего трека в текущем списке; вне списка — в библиотеку. */
  const onLocateClick = e => {
    e.stopPropagation();
    if (gesture.suppressClick || gesture.dismissing) return;
    try { locateService.locateCurrent(); }
    catch (err) { console.error('[Mini] locate', err); }
  };
  const onKeydown = e => {
    if (e.key !== 'Enter') return;
    const id = store.get().player.currentId;
    if (id) router.navigate('/track/' + id);
  };
  const onRoute = e => { currentPath = e.detail.path; applyVisibility(); };

  mini.addEventListener('click', onClick);
  if (refs.locate) refs.locate.addEventListener('click', onLocateClick);
  refs.play.addEventListener('click', onPlayClick);
  refs.next.addEventListener('click', onNextClick);
  mini.addEventListener('keydown', onKeydown);
  window.addEventListener('onyx:route', onRoute);

  /* library.tracks в селекторе обязателен: именно он приносит
  патчи тегов (upsertTracks/patchTracks+touchLibrary). */
  const un = store.subscribe(['player', 'library'], paint,
    s => [s.player.currentId, s.player.playing, s.library.tracks]);

  paint();
  console.log('[Mini] хотбар смонтирован (текст/арт/транспорт красятся независимо)');

  // TODO: Future Enhancement — long-press на обложке = меню трека (trackMenu).
  return {
    el: mini,
    refresh: paint,
    destroy() {
      alive = false;
      un();
      coverToken++;
      gesture.destroy();
      taskbar.destroy();
      mini.removeEventListener('click', onClick);
      if (refs.locate) refs.locate.removeEventListener('click', onLocateClick);
      refs.play.removeEventListener('click', onPlayClick);
      refs.next.removeEventListener('click', onNextClick);
      mini.removeEventListener('keydown', onKeydown);
      window.removeEventListener('onyx:route', onRoute);
      document.documentElement.style.removeProperty('--mini-inset');
      lastInset = null;
      console.log('[Mini] хотбар размонтирован');
    },
  };
}
export default { miniPlayerHtml, createMiniPlayer };