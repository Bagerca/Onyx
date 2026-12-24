// js/views/collections/detailView.js
/* ============================================================
ONYX · Коллекции: деталь альбома — ОРКЕСТРАТОР.
ИЗМЕНЕНО (рефакторинг, партия B): файл держал шаблон, героя,
меню и пикер в одном замыкании — асимметрия с artistView, который
уже разложен. Теперь зеркалим проверенный паттерн:
detail/dom.js     разметка + refs (классы 1:1)
detail/hero.js    титул / исполнители / чипы (чистый DOM-писатель)
detail/menus.js   состав меню строки и шапки (хуки состояния)
Здесь остались: col()/coverToken, фон и акцент (общие контроллеры),
виртуальный список, обложки, перестановка, locate-провайдер,
подписки, confirm+Undo-тосты и cleanup.
ИЗМЕНЕНО (ОЧЕРЕДЬ = ТОЛЬКО РУЧНОЕ): тап по строке запускает трек
через player.playTrack с источником альбома — очередь не
наполняется; после ручной очереди продолжение пойдёт в порядке
этой коллекции. «Слушать/Вперемешку» — общий shared-запуск.
НОВОЕ (МАССОВЫЙ ВЫБОР): pick-слот строк + панель selectionBar
(источник — этот альбом). Режим живёт в Store (queueSelection),
поэтому отметки переживают навигацию и скролл; renderRow читает
состояние живьём, vlist.update() — только на вход/выход режима.
ПОВЕДЕНИЕ НЕ МЕНЯЛОСЬ:
· порядок отрисовки render() дословный: текст → async-обложка
  (токен) → фон/акцент → список → empty → playToggle → list.refresh;
· меню строки — те же 4 пункта (без канонического openTrackMenu);
· удаление альбома: confirm → remove → /collections → тост с Undo;
· «Назад» — navigate('/collections'), как в исходнике;
· акцент от главной картинки (обложка коллекции, иначе трек-носитель).
ИЗМЕНЕНО (партия U1b-2): селектор обложки строки экранируется
ОБЩИМ cssEscape из helpers (fallback для старых WebView).
============================================================ */
import store from '../../store.js';
import router from '../../router.js';
import player from '../../components/player.js';
import collectionService from '../../services/collectionService.js';
import locateService from '../../services/locateService.js';
import queueSelection from '../../services/queueSelection.js';
import VirtualList from '../../components/virtualList.js';
import { collectionRow } from '../../components/trackCard.js';
import { createTrackList } from '../../components/trackList.js';
import { createSelectionBar } from '../../components/selectionBar.js';
import { createCoverLoader } from '../../components/coverLoader.js';
import { createBackdropLayers } from '../../components/backdropLayers.js';
import { createScreenAccent } from '../../components/screenAccent.js';
import { renderEmpty } from '../../components/emptyState.js';
import { confirmDialog, toast } from '../../components/modal.js';
import { openCollectionForm } from '../../components/collectionPicker.js';
import { icon } from '../../utils/icons.js';
import { debounce, cssEscape } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';
import { playCollectionTracks } from './shared.js';
import { openTrackPicker } from './picker.js';
import { createRowOrder } from './rowOrder.js';
import { createPlayToggle } from './playToggle.js';
import { buildDetailDom } from './detail/dom.js';
import { createDetailHero } from './detail/hero.js';
import { openDetailRowMenu, openDetailHeaderMenu } from './detail/menus.js';

export function mountDetail(outlet, id) {
  const col = () => collectionService.get(id);
  if (!col()) {
    const el = document.createElement('section');
    el.className = 'view';
    const box = document.createElement('div');
    el.appendChild(box);
    renderEmpty(box, {
      icon: 'alert',
      title: t('collections.notFound'),
      actions: [{ label: t('collections.title'), kind: 'primary', onClick: () => router.navigate('/collections') }],
    });
    outlet.appendChild(el);
    return () => {};
  }

  let alive = true, coverToken = 0;
  const { el: view, refs } = buildDetailDom();
  outlet.appendChild(view);
  const listEl = refs.list, emptyEl = refs.empty;

  /* ---------- герой: текстовый блок (detail/hero.js) ---------- */
  const hero = createDetailHero({ refs });

  /* ---------- фон: общий контроллер + общий конвейер ---------- */
  const backdrop = createBackdropLayers({
    a: refs.bdA,
    b: refs.bdB,
    root: view,
    glowVar: '--col-art-glow',
    idOf: c => c.id,
    resolve: c => collectionService.backdropUrl(c),
  });

  /* ---------- адаптивная тема: общий контроллер акцента ---------- */
  const accent = createScreenAccent({
    root: view,
    getSubject: col,
    resolve: async c => {
      const { coverTrack } = collectionService.totals(c);
      const cacheKey = c.coverKey || (coverTrack && coverTrack.coverKey) || null;
      let url = null;
      try { url = await collectionService.coverUrl(c); }
      catch (e) { console.warn('[Collections] обложка для акцента:', e && e.message); }
      if (!url) return null;   // нет арта — честный нейтральный
      return { url, cacheKey };
    },
  });

  /* ---------- ленивые обложки (единый конвейер) ---------- */
  const covers = createCoverLoader({
    onPaint: (tr, url) => {
      const el = listEl.querySelector(`[data-id="${cssEscape(tr.id)}"] [data-cover]`);
      if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
    },
  });

  /* pick-слот строки: живое состояние выбора (скролл не теряет отметки). */
  const pickFor = tid => (queueSelection.isActive() ? { selected: queueSelection.has(tid) } : null);

  const vlist = new VirtualList(listEl, (tr, i) => {
    const p = store.get().player;
    return collectionRow(tr, {
      index: i,
      url: covers.urlFor(tr),
      current: p.currentId === tr.id,
      playing: p.playing,
      pick: pickFor(tr.id),
    });
  }, { keyOf: tr => tr.id });
  vlist.onPaint = items => covers.load(items);

  /* ---------- меню строки: состав в detail/menus.js, состояние здесь ---------- */
  function openRowMenu(i) {
    const c = col(); if (!c) return;
    const tr = store.findTrack(c.trackIds[i]); if (!tr) return;
    openDetailRowMenu(tr, {
      ids: c.trackIds,
      index: i,
      onMove: async (idx, dir) => { await collectionService.move(id, idx, dir); render(); },
      onRemove: async track => {
        await collectionService.removeTracks(id, [track.id]); render();
        toast(t('collections.trackRemoved'), 'info', 6000, {
          label: t('toast.undo'),
          onClick: async () => { await collectionService.addTracks(id, [track.id]); render(); },
        });
      },
    });
  }

  /* ---------- поведение списка (единый контроллер) ---------- */
  const list = createTrackList(listEl, {
    rowSel: '.col-row',
    moreSel: '[data-rmore]',
    onActivate: tid => {
      const c = col();
      if (c && tid) player.playTrack(tid, { autoplay: true, source: { kind: 'album', key: id, name: c.name || '' } });
    },
    onMore: btn => openRowMenu(Number(btn.dataset.rmore)),
    playing: {
      mode: 'slot',
      slotSel: '[data-num]',
      numberOf: row => String(Number(row.dataset.idx) + 1),
    },
    pick: {
      isActive: queueSelection.isActive,
      has: queueSelection.has,
      onToggle: queueSelection.toggle,
    },
    onCoverError: tid => {
      const tr = store.findTrack(tid);
      if (!tr) return false;
      const ok = covers.retry(tr);
      if (ok) console.warn('[Collections] битый URL обложки, перезапрашиваю:', tr.name);
      return ok;
    },
  });

  /* ---------- перетаскивание: общий с профилем модуль ---------- */
  const rowOrder = createRowOrder(listEl, {
    onReorder: async (from, to) => {
      await collectionService.reorder(id, from, to);
      render();
    },
  });

  /* ---------- кнопка «Слушать/Пауза»: общий контроллер ---------- */
  const playToggle = createPlayToggle({
    btn: refs.play,
    getIds: () => { const c = col(); return c ? c.trackIds : []; },
  });

  /* ---------- панель массового выбора (источник — этот альбом) ---------- */
  const bar = createSelectionBar({
    root: view,
    getSource: () => {
      const c = col();
      return c ? { kind: 'album', key: id, name: c.name || '' } : null;
    },
    onModeChange: active => {
      view.classList.toggle('is-picking', active);
      vlist.update();
      list.refresh();
    },
  });

  /* ---------- отрисовка экрана (порядок дословный) ---------- */
  async function render() {
    if (!alive) return;
    const c = col(); if (!c) { router.navigate('/collections'); return; }
    const tracks = collectionService.tracksOf(c);
    const { count, duration } = collectionService.totals(c);
    hero.paint(c, { tracks, count, duration });

    const token = ++coverToken;
    try {
      const url = await collectionService.coverUrl(c);
      if (!alive || token !== coverToken) return;
      refs.cover.innerHTML = url ? `<img src="${url}" alt="">` : icon('disc');
    } catch (e) { console.warn('[Collections] cover', e); }

    backdrop.update(c);
    accent.apply(c);
    vlist.setItems(tracks);
    const showEmpty = tracks.length === 0;
    listEl.classList.toggle('hidden', showEmpty);
    emptyEl.classList.toggle('hidden', !showEmpty);
    if (showEmpty) {
      renderEmpty(emptyEl, {
        icon: 'music',
        title: t('collections.emptyTracks'),
        text: t('collections.emptyTracksText'),
        actions: [{ label: t('collections.addTracks'), icon: 'plus', kind: 'primary', onClick: openPicker }],
      });
    }
    playToggle.sync();
    list.refresh();
  }
  const renderDebounced = debounce(render, 150);

  function openPicker() {
    const c = col();
    openTrackPicker(c, { onAdded: render });
  }

  /* ---------- шапка и герой: именованные обработчики ---------- */
  const onBack = () => router.navigate('/collections');
  const onPlay = () => {
    const p = store.get().player;
    const c = col();
    if (p.currentId && c.trackIds.includes(p.currentId)) player.playPause();
    else playCollectionTracks(c);
  };
  const onShuffle = () => playCollectionTracks(col(), { shuffle: true });
  const onAdd = () => openPicker();
  const onMenu = () => {
    const c = col(); if (!c) return;
    openDetailHeaderMenu(c, {
      onEdit: () => openCollectionForm({ collection: c, onSaved: render }),
      onDelete: async () => {
        const ok = await confirmDialog({
          title: t('collections.delete'),
          text: t('collections.deleteConfirm', { name: c.name }),
          confirmLabel: t('common.delete'),
          danger: true,
        });
        if (!ok) return;
        const removed = await collectionService.remove(id);
        router.navigate('/collections');
        toast(t('collections.deleted'), 'info', 6000, {
          label: t('toast.undo'),
          onClick: () => collectionService.restore(removed),
        });
      },
    });
  };

  refs.back.addEventListener('click', onBack);
  refs.play.addEventListener('click', onPlay);
  refs.shuffle.addEventListener('click', onShuffle);
  refs.add.addEventListener('click', onAdd);
  refs.menu.addEventListener('click', onMenu);

  /* ---------- «Найти играющий трек» внутри этой коллекции ---------- */
  function locate(trackId) {
    if (!trackId || !alive) return false;
    const c = col();
    if (!c) return false;
    const tracks = collectionService.tracksOf(c);
    const idx = tracks.findIndex(tr => tr.id === trackId);
    if (idx < 0) return false;
    vlist.setItems(tracks);
    return locateService.revealInList({ listEl, vlist, index: idx, id: trackId });
  }
  const unLocate = locateService.registerProvider(locate);

  const un1 = store.subscribe(['collections', 'library'], renderDebounced,
    s => [s.collections, s.library.tracks]);
  const un2 = store.subscribe(['player'], () => playToggle.sync(),
    s => [s.player.currentId, s.player.playing]);

  render();
  console.log('[Collections] альбом открыт:', id, '(дом/герой/меню вынесены; акцент и play-кнопка — общие модули)');

  return () => {
    alive = false;
    coverToken++;
    unLocate();
    un1();
    un2();
    refs.back.removeEventListener('click', onBack);
    refs.play.removeEventListener('click', onPlay);
    refs.shuffle.removeEventListener('click', onShuffle);
    refs.add.removeEventListener('click', onAdd);
    refs.menu.removeEventListener('click', onMenu);
    bar.destroy();
    rowOrder.destroy();
    list.destroy();
    vlist.destroy();
    covers.destroy();
    backdrop.destroy();
    hero.destroy();
    playToggle.destroy();
    accent.destroy();   // снимает скоуп-переменные и глушит observer
  };
}

export default { mountDetail };