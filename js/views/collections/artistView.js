// js/views/collections/artistView.js
/* ============================================================
ONYX · Профиль исполнителя (#/artists/:key) — ОРКЕСТРАТОР.
Производная «коллекция»: состав = треки, где артист автор ИЛИ
фитующий (parseCredits). Не персистится — правка тегов мгновенно
меняет состав профиля.
ИЗМЕНЕНО (декомпозиция): файл был ~600 строк и держал ~20
обязанностей. Теперь он только собирает модули и владеет
состоянием экрана:
artist/dom.js         разметка + refs (классы 1:1)
artist/hero.js        лейбл, имя, роли, алиасы, чипы
artist/avatar.js      аватар героя + копирование имени файла
artist/avatars.js     шторка «Аватары профилей» (объединённые)
artist/menus.js       состав меню строки и шапки
components/screenAccent.js   общий контроллер акцента (был свой)
collections/playToggle.js    общая кнопка «Слушать/Пауза»
services/artistAvatarService.resolveGroup  общий перебор имён
Здесь остались: guard «профиль не найден», отображаемый порядок
(displayed — единственный источник для меню, drag и locate),
виртуальный список, обложки, перестановка, locate-провайдер,
подписки, навигация после merge и cleanup.
ИЗМЕНЕНО (ОЧЕРЕДЬ = ТОЛЬКО РУЧНОЕ): тап по строке запускает трек
через player.playTrack с источником профиля — очередь не
наполняется; продолжение после ручной очереди идёт в порядке
этого экрана (artistTracks = displayed).
НОВОЕ (МАССОВЫЙ ВЫБОР): pick-слот строк + панель selectionBar
(источник — этот профиль). Состояние выбора в Store, отметки
переживают навигацию и скролл; vlist.update() — только на
вход/выход режима.
ПОВЕДЕНИЕ НЕ МЕНЯЛОСЬ:
· ручной порядок грузится по каноническому ключу группы;
· акцент — от аватара (приоритет) иначе от обложки трека;
· событие 'onyx:artists-changed' перерисовывает экран;
· после смены канонического ключа — replace-навигация на него.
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
import { toast } from '../../components/modal.js';
import { debounce, cssEscape } from '../../utils/helpers.js';
import { artistKey } from '../../utils/credits.js';
import { t } from '../../utils/strings.js';
import { playCollectionTracks } from './shared.js';
import { createRowOrder } from './rowOrder.js';
import { openMergeDialog, confirmUnmerge } from './mergeDialog.js';
import { createPlayToggle } from './playToggle.js';
import { buildArtistDom } from './artist/dom.js';
import { createArtistHero } from './artist/hero.js';
import { createArtistAvatar } from './artist/avatar.js';
import { openAvatarsSheet } from './artist/avatars.js';
import { openArtistHeaderMenu, openArtistRowMenu } from './artist/menus.js';

export function mountArtist(outlet, key) {
  const group = () => collectionService.artistByKey(key);
  if (!group()) {
    const el = document.createElement('section');
    el.className = 'view';
    const box = document.createElement('div');
    el.appendChild(box);
    renderEmpty(box, {
      icon: 'user',
      title: t('artists.notFound'),
      actions: [{ label: t('collections.title'), kind: 'primary', onClick: () => router.navigate('/collections') }],
    });
    outlet.appendChild(el);
    return () => {};
  }

  let alive = true;
  /* Отображаемый порядок — единственный источник для меню строки,
     перетаскивания и поиска играющего трека. */
  let displayed = [];
  const { el: view, refs } = buildArtistDom();
  outlet.appendChild(view);
  const displayedIds = () => displayed.map(tr => tr.id);

  /* playCollectionTracks ждёт объект с trackIds — подменяем порядок. */
  const playOrder = () => {
    const g = group();
    return g ? { ...g, trackIds: displayedIds() } : null;
  };

  /* ---------- аватары объединённого профиля: один вход на два жеста ---------- */
  const manageAvatars = g => {
    const cur = g || group();
    if (!cur) return;
    openAvatarsSheet(cur).catch(e => console.error('[Artist] шторка аватаров:', e));
  };

  /* ---------- герой и аватар ---------- */
  const hero = createArtistHero({ refs });
  const avatar = createArtistAvatar({ refs, getGroup: group, onManageAvatars: manageAvatars });

  /* ---------- фон: аватар приоритетнее обложки трека ---------- */
  const backdrop = createBackdropLayers({
    a: refs.bdA,
    b: refs.bdB,
    root: view,
    glowVar: '--col-art-glow',
    idOf: g => g.key,
    resolve: async g => {
      const av = await avatar.resolvePrimary(g);
      if (av) return collectionService.backdropUrl({ ...g, coverKey: av.idbKey });
      return collectionService.backdropUrl(g);
    },
  });

  /* ---------- адаптивная тема: общий контроллер акцента ---------- */
  const accent = createScreenAccent({
    root: view,
    getSubject: group,
    resolve: async (g, isStale) => {
      const av = await avatar.resolvePrimary(g, isStale);
      if (av) return { url: av.url, cacheKey: av.idbKey };
      if (isStale()) return null;
      const ct = g.coverTrack || null;
      let url = null;
      try { url = await collectionService.coverUrl(g); }
      catch (e) { console.warn('[Artist] обложка для акцента:', e && e.message); }
      if (!url) return null;   // нет ни аватара, ни арта — нейтральный
      return { url, cacheKey: (ct && ct.coverKey) || null };
    },
  });

  /* ---------- ленивые обложки списка (единый конвейер) ---------- */
  const covers = createCoverLoader({
    onPaint: (tr, url) => {
      const el = refs.list.querySelector(`[data-id="${cssEscape(tr.id)}"] [data-cover]`);
      if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
    },
  });

  /* pick-слот строки: живое состояние выбора (скролл не теряет отметки). */
  const pickFor = tid => (queueSelection.isActive() ? { selected: queueSelection.has(tid) } : null);

  const vlist = new VirtualList(refs.list, (tr, i) => {
    const p = store.get().player;
    return collectionRow(tr, {
      index: i,
      url: covers.urlFor(tr),
      current: p.currentId === tr.id,
      playing: p.playing,
      showAlbum: true,   // у артиста треки с разных пластинок
      pick: pickFor(tr.id),
    });
  }, { keyOf: tr => tr.id });
  vlist.onPaint = items => covers.load(items);

  /* ---------- перестановка: общий с альбомом модуль ---------- */
  async function applyOrder(from, to) {
    const g = group();
    if (!g) return;
    await collectionService.reorderArtist(g.key, from, to, displayedIds());
    render();
  }
  const rowOrder = createRowOrder(refs.list, { onReorder: applyOrder });
  async function moveRow(i, dir) {
    const to = i + dir;
    if (to < 0 || to >= displayed.length) return;
    await applyOrder(i, to);
  }

  /* ---------- поведение списка (единый контроллер) ---------- */
  const list = createTrackList(refs.list, {
    rowSel: '.col-row',
    moreSel: '[data-rmore]',
    onActivate: tid => {
      if (!tid) return;
      const g = group();
      if (g) player.playTrack(tid, { autoplay: true, source: { kind: 'artist', key: g.key, name: g.name || '' } });
    },
    onMore: btn => {
      const i = Number(btn.dataset.rmore);
      const tr = displayed[i];
      if (tr) openArtistRowMenu(tr, { ids: displayedIds(), index: i, onMove: moveRow });
    },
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
      if (ok) console.warn('[Artist] битый URL обложки, перезапрашиваю:', tr.name);
      return ok;
    },
  });

  const playToggle = createPlayToggle({ btn: refs.play, getIds: () => {
    const g = group();
    return g ? g.trackIds : [];
  } });

  /* ---------- панель массового выбора (источник — этот профиль) ---------- */
  const bar = createSelectionBar({
    root: view,
    getSource: () => {
      const g = group();
      return g ? { kind: 'artist', key: g.key, name: g.name || '' } : null;
    },
    onModeChange: active => {
      view.classList.toggle('is-picking', active);
      vlist.update();
      list.refresh();
    },
  });

  /* ---------- отрисовка экрана ---------- */
  function render() {
    if (!alive) return;
    const g = group();
    if (!g) { router.navigate('/collections'); return; }
    displayed = collectionService.artistTracks(g);
    hero.paint(g);
    avatar.paint(g);
    backdrop.update(g);
    accent.apply(g);
    vlist.setItems(displayed);
    const showEmpty = displayed.length === 0;
    refs.list.classList.toggle('hidden', showEmpty);
    refs.empty.classList.toggle('hidden', !showEmpty);
    if (showEmpty) {
      renderEmpty(refs.empty, { icon: 'user', title: t('artists.emptyTitle'), text: t('artists.emptyText') });
    }
    playToggle.sync();
    list.refresh();
  }
  const renderDebounced = debounce(render, 150);

  /* ---------- действия героя и шапки ---------- */
  const onBack = () => router.back('/collections');
  const onPlay = () => {
    const p = store.get().player;
    const g = group();
    if (g && p.currentId && g.trackIds.includes(p.currentId)) player.playPause();
    else playCollectionTracks(playOrder());
  };
  const onShuffle = () => playCollectionTracks(playOrder(), { shuffle: true });
  const onMenu = () => {
    const g = group();
    if (!g) return;
    openArtistHeaderMenu(g, {
      onPlay: () => playCollectionTracks(playOrder()),
      onShuffle: () => playCollectionTracks(playOrder(), { shuffle: true }),
      canReset: collectionService.hasArtistOrder(g.key),
      onReset: async () => {
        await collectionService.resetArtistOrder(g.key);
        render();
        toast(t('library.sort.title'), 'info', 1800);
      },
      onAvatars: () => manageAvatars(g),
      onMerge: () => openMergeDialog(g, {
        onMerged: ng => {
          if (!alive) return;
          const canonical = ng && ng.keys && ng.keys[0];
          if (canonical && canonical !== artistKey(key)) {
            /* Канонический ключ сменился — URL ведём на него (replace,
               чтобы Back не возвращал на устаревший ключ участника). */
            router.navigate('/artists/' + encodeURIComponent(canonical), true);
          } else {
            render();
          }
        },
      }),
      onUnmerge: () => confirmUnmerge(g, { onDone: () => { if (alive) render(); } }),
    });
  };

  refs.back.addEventListener('click', onBack);
  refs.play.addEventListener('click', onPlay);
  refs.shuffle.addEventListener('click', onShuffle);
  refs.menu.addEventListener('click', onMenu);

  /* ---------- «Найти играющий трек» внутри профиля артиста ---------- */
  function locate(trackId) {
    if (!trackId || !alive) return false;
    const g = group();
    if (!g) return false;
    const tracks = collectionService.artistTracks(g);
    const idx = tracks.findIndex(tr => tr.id === trackId);
    if (idx < 0) return false;
    displayed = tracks;
    vlist.setItems(tracks);
    return locateService.revealInList({ listEl: refs.list, vlist, index: idx, id: trackId });
  }
  const unLocate = locateService.registerProvider(locate);

  const un1 = store.subscribe(['library'], renderDebounced, s => [s.library.tracks]);
  const un2 = store.subscribe(['player'], () => playToggle.sync(), s => [s.player.currentId, s.player.playing]);

  /* Конфигурация объединения изменилась (здесь или из списка) — перерисовка. */
  const onArtistsChanged = () => renderDebounced();
  window.addEventListener('onyx:artists-changed', onArtistsChanged);

  render();

  /* Сохранённый ручной порядок доезжает из IndexedDB — перерисовываем.
     Ключ — канонический (у объединённой группы порядок живёт под ним). */
  collectionService.loadArtistOrder((group() && group().key) || key)
    .then(() => { if (alive) render(); })
    .catch(e => console.warn('[Artist] порядок треков:', e && e.message));

  console.log('[Artist] профиль открыт:', key);

  // TODO: Future Enhancement — топ-коллаборации артиста чипами (cooc из credits).
  return () => {
    alive = false;
    window.removeEventListener('onyx:artists-changed', onArtistsChanged);
    unLocate();
    un1();
    un2();
    refs.back.removeEventListener('click', onBack);
    refs.play.removeEventListener('click', onPlay);
    refs.shuffle.removeEventListener('click', onShuffle);
    refs.menu.removeEventListener('click', onMenu);
    bar.destroy();
    rowOrder.destroy();
    list.destroy();
    vlist.destroy();
    covers.destroy();
    backdrop.destroy();
    avatar.destroy();
    hero.destroy();
    playToggle.destroy();
    accent.destroy();   // снимает скоуп-переменные и глушит observer
  };
}

export default { mountArtist };