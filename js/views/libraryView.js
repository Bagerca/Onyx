// js/views/libraryView.js
/* ============================================================
ONYX · Библиотека.
УНИФИКАЦИЯ: разметка строки — trackCard; поведение — trackList;
меню — trackMenu; пустые состояния — emptyState; прогресс —
progressBar; сортировка/поиск — utils/sorters, utils/search;
ленивые обложки — coverLoader.
ИЗМЕНЕНО (ОЧЕРЕДЬ = ТОЛЬКО РУЧНОЕ): тап по треку больше не
кладёт его в очередь. Запуск идёт через player.playTrack(id,
{source: SOURCE}) — трек играет, очередь не трогается, а порядок
библиотеки запоминается как ИСТОЧНИК: когда ручная очередь
закончится, продолжение пойдёт по этому порядку. Меню трека и
подсказки поиска получают тот же источник.
НОВОЕ (МАССОВЫЙ ВЫБОР): режим queuePick (services/queueSelection).
Пока он активен, строки несут ведущий полый квадрат (trackCard
pick-слот), тап по строке ОТМЕЧАЕТ трек вместо запуска (pick-
контракт trackList), а внизу живёт панель selectionBar с счётчиком
и «Добавить в очередь». Состояние выбора — в Store, поэтому
переживает навигацию и скролл виртуального списка: renderRow
читает его живьём, vlist.update() зовётся только на вход/выход
режима, не на каждый тап.
Баннер обхода, стриминг, маяк ожидания, locate и
детерминированное «Вперемешку» — прежние.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import player from '../components/player.js';
import fileService from '../services/fileService.js';
import tagService from '../services/tagService.js';
import locateService from '../services/locateService.js';
import queueSelection from '../services/queueSelection.js';
import VirtualList from '../components/virtualList.js';
import { trackRow, searchRowHtml } from '../components/trackCard.js';
import { createTrackList } from '../components/trackList.js';
import { createSelectionBar } from '../components/selectionBar.js';
import { createCoverLoader } from '../components/coverLoader.js';
import { renderEmpty } from '../components/emptyState.js';
import { openTrackMenu } from '../components/trackMenu.js';
import { createProgressBar, scanProgress } from '../components/progressBar.js';
import { openSortSheet } from '../components/sortSheet.js';
import { createSearchBar } from '../components/searchBar.js';
import { toast } from '../components/modal.js';
import { creditsHtml, creditsText } from '../utils/credits.js';
import { TRACK_CMP, makeSort, trackSortOptions, SHUFFLE_KEY } from '../utils/sorters.js';
import { newShuffleSeed } from '../utils/shuffle.js';
import { TRACK_RULES, rankSearch, matchesQuery } from '../utils/search.js';
import { icon } from '../utils/icons.js';
import { $, esc, debounce, cssEscape } from '../utils/helpers.js';
import { t } from '../utils/strings.js';

/* Источник очереди для этого экрана: глобальный порядок библиотеки. */
const SOURCE = { kind: 'library' };

export function mount(outlet) {
  const ui = () => store.get().ui;
  const lib = () => store.get().library;
  const pl = () => store.get().player;
  let alive = true;

  const view = document.createElement('section');
  view.className = 'view';
  view.innerHTML = `
<div class="lib-top" data-libtop>
<button class="icon-btn" data-sort aria-label="${esc(t('sort.title'))}" title="${esc(t('sort.title'))}">${icon('filter')}</button>
</div>
<div class="scan-banner hidden" data-banner>
<div class="scan-banner-top"><span class="loader-squares"><i></i><i></i><i></i></span><span data-banner-label></span><span class="num" data-banner-num></span></div>
<div class="scan-bar"><i data-banner-bar></i></div>
</div>
<div class="vlist" data-list></div>
<div class="empty hidden" data-empty></div>`;
  outlet.appendChild(view);

  const listEl = $('[data-list]', view), emptyEl = $('[data-empty]', view);
  const bannerBar = createProgressBar($('[data-banner-bar]', view), { mode: 'width' });

  $('[data-sort]', view).addEventListener('click', () => {
    openSortSheet({
      title: t('sort.title'), options: trackSortOptions(), value: ui().sort, dir: ui().sortDir,
      onChange: ({ key, dir }) => {
        const patch = { sort: key, sortDir: dir };
        if (key === SHUFFLE_KEY) {
          patch.sortSeed = newShuffleSeed();
          try { listEl.scrollTop = 0; } catch (e) { console.warn('[Library] scrollTop', e && e.message); }
          console.log('[Library] сортировка вперемешку, сид:', patch.sortSeed);
        } else {
          console.log('[Library] сортировка:', key, dir);
        }
        store.setUi(patch);
      }
    });
  });

  const sb = createSearchBar({
    placeholder: t('library.search'),
    value: ui().search,
    suggest: q => rankSearch(lib().tracks, q, TRACK_RULES, { limit: 5 }),
    renderRow: (tr, active) => searchRowHtml({
      id: tr.id, active,
      cover: icon('music'),
      title: tr.title,
      sub: creditsHtml(tr),
      subTitle: creditsText(tr),
      dur: tr.duration,
    }),
    paintRow: async (tr, listEl2) => {
      const url = await tagService.coverUrl(tr);
      const el = listEl2.querySelector(`[data-scover="${cssEscape(tr.id)}"]`);
      if (url && el) el.innerHTML = `<img src="${url}" alt="">`;
    },
    onSearch: q => store.setUi({ search: q }),
    onPick: tr => {
      player.playTrack(tr.id, { autoplay: true, source: SOURCE });
      router.navigate('/track/' + tr.id);
    }
  });
  $('[data-libtop]', view).prepend(sb.el);

  let visible = [];
  function compute() {
    const { search, sort, sortDir, sortSeed } = ui();
    let tracks = lib().tracks;
    if (search.trim()) tracks = tracks.filter(tr => matchesQuery(search, tr.title, tr.artist, tr.album));
    visible = tracks.slice().sort(makeSort(TRACK_CMP, sort, sortDir, 'title', sortSeed));
  }

  const covers = createCoverLoader({
    onPaint: (tr, url) => {
      const el = listEl.querySelector(`[data-id="${cssEscape(tr.id)}"] [data-cover]`);
      if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
    }
  });

  /* pick-слот строки: читает ЖИВОЕ состояние выбора, поэтому
     скролл виртуального списка не теряет отметки. */
  const pickFor = id => (queueSelection.isActive() ? { selected: queueSelection.has(id) } : null);

  const vlist = new VirtualList(listEl, tr => {
    const p = pl();
    return trackRow(tr, {
      url: covers.urlFor(tr),
      current: p.currentId === tr.id,
      playing: p.playing,
      pick: pickFor(tr.id),
    });
  }, { keyOf: tr => tr.id });
  vlist.onPaint = items => covers.load(items);

  const list = createTrackList(listEl, {
    onActivate: id => {
      if (!id) return;
      if (pl().currentId === id) player.playPause();
      else player.playTrack(id, { autoplay: true, source: SOURCE });
    },
    onMore: btn => {
      const tr = store.findTrack(btn.dataset.more);
      if (tr) openTrackMenu(tr, { source: SOURCE });
    },
    playing: { mode: 'inline', beforeSel: '.track-dur' },
    pick: {
      isActive: queueSelection.isActive,
      has: queueSelection.has,
      onToggle: queueSelection.toggle,
    },
    onCoverError: id => {
      const tr = store.findTrack(id);
      if (!tr) return false;
      const ok = covers.retry(tr);
      if (ok) console.warn('[Library] битый URL обложки, перезапрашиваю:', tr.name);
      return ok;
    },
  });

  /* ---------- панель массового выбора (низ экрана, data-taskbar) ---------- */
  const bar = createSelectionBar({
    root: view,
    getSource: () => SOURCE,
    onModeChange: active => {
      view.classList.toggle('is-picking', active);
      vlist.update();      // пересборка окна: квадраты появились/исчезли
      list.refresh();
    },
  });

  /* ---------- баннер: обход папки / индексация / чтение тегов ---------- */
  let lastBanner = '';
  function updateBanner() {
    const sp = scanProgress(lib().scan);
    const sig = `${sp.active}|${sp.status}|${sp.done}|${sp.total}|${sp.found}`;
    if (sig === lastBanner) return;
    lastBanner = sig;
    const banner = $('[data-banner]', view);
    banner.classList.toggle('hidden', !sp.active);
    banner.classList.toggle('is-walking', sp.walking);
    bannerBar.setIndeterminate(sp.indeterminate);
    if (!sp.active) return;
    $('[data-banner-label]', view).textContent = sp.walking
      ? t('library.scan.walking')
      : t(sp.status === 'reading' ? 'library.scan.reading' : 'library.scan.scanning');
    $('[data-banner-num]', view).textContent = sp.walking
      ? t('library.scan.foundCount', { n: sp.found })
      : `${sp.done}/${sp.total}`;
    bannerBar.set(sp.ratio);
  }

  let lastEmptySig = '';
  function refresh() {
    if (!alive) return;
    compute();
    const total = lib().tracks.length, search = ui().search;
    const sp = scanProgress(lib().scan);
    sb.setValue(search);
    vlist.setItems(visible);
    const showEmpty = visible.length === 0;
    listEl.classList.toggle('hidden', showEmpty);
    emptyEl.classList.toggle('hidden', !showEmpty);
    const sig = showEmpty ? `${total}|${search}|${sp.status}|${sp.active}` : '';
    if (showEmpty && sig !== lastEmptySig) {
      lastEmptySig = sig;
      if (sp.active) {
        renderEmpty(emptyEl, { icon: 'folder', beacon: true });
      } else if (total || search) {
        renderEmpty(emptyEl, {
          icon: 'search',
          title: t('library.noResults'),
          text: t('library.noResultsText'),
        });
      } else if (sp.status === 'error') {
        renderEmpty(emptyEl, {
          icon: 'alert', tone: 'danger',
          title: t('library.error.title'),
          text: lib().scan.error || '',
          actions: [{ label: t('common.retry'), icon: 'refresh', kind: 'primary', onClick: () => fileService.pickAndScan() }],
        });
      } else {
        renderEmpty(emptyEl, {
          icon: 'folder',
          beacon: true,
          actions: [{ label: t('library.empty.pick'), icon: 'folderPlus', kind: 'primary', iconOnly: true, onClick: () => fileService.pickAndScan() }],
        });
      }
    } else if (!showEmpty) lastEmptySig = '';
    updateBanner();
    list.syncPlaying(pl());
  }
  const refreshDebounced = debounce(refresh, 120);

  /* ---------- «Найти играющий трек» ---------- */
  function locate(id) {
    if (!id || !alive) return false;
    if (!lib().tracks.some(tr => tr.id === id)) return false;
    let idx = visible.findIndex(tr => tr.id === id);
    if (idx < 0) {
      if (!ui().search) return false;
      console.log('[Library] играющий трек скрыт поиском — сбрасываю фильтр:', id);
      store.setUi({ search: '' });
      refresh();
      idx = visible.findIndex(tr => tr.id === id);
      if (idx < 0) return false;
      toast(t('player.locateSearchCleared'), 'info');
    }
    return locateService.revealInList({ listEl, vlist, index: idx, id });
  }
  const unLocate = locateService.registerProvider(locate);

  const un1 = store.subscribe(['library', 'ui'], refreshDebounced,
    s => [s.library.tracks, s.library.scan.status, s.library.scan.done, s.library.scan.total, s.library.scan.found,
      s.ui.search, s.ui.sort, s.ui.sortDir, s.ui.sortSeed]);

  refresh();

  const pendingLocate = locateService.consumePending();
  if (pendingLocate) {
    requestAnimationFrame(() => {
      if (!alive) return;
      if (!locate(pendingLocate)) toast(t('player.locateNotFound'), 'warning');
    });
  }

  return () => {
    alive = false;
    unLocate();
    un1();
    bar.destroy();
    list.destroy();
    vlist.destroy();
    sb.destroy();
    covers.destroy();
    bannerBar.destroy();
  };
}

// TODO: Future Enhancement — пакетные теги/коллекции поверх того же
// состояния queuePick (режим выбора уже общий для трёх экранов).
export default { mount };