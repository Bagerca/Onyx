// js/views/libraryView.js
/* ============================================================
ONYX · Библиотека.
УНИФИКАЦИЯ:
· разметка строки и подсказки поиска → components/trackCard.js;
· клик/клавиатура/is-current/eq/битые обложки → components/trackList.js;
· меню трека и модалка «Подробнее» → components/trackMenu.js;
· пустые состояния (нет результатов / ошибка / нет папки) →
components/emptyState.js;
· прогресс скана и деривация статуса → components/progressBar.js;
· сортировка → utils/sorters.js, поиск → utils/search.js;
· ленивые обложки → components/coverLoader.js (ключ=coverKey, retry).
Своей логики списка, меню и empty здесь больше нет.
Пустая библиотека — purely graphical: маяк + одна неоновая
иконка-кнопка «Выбрать папку» (iconOnly, без подписи и заголовка).
Поиск/ошибка сохраняют свои пояснения.
ИЗМЕНЕНО: дублирующий чип активного поиска (.filter-chip) удалён.
Запрос всегда виден в самом поле и очищается его крестиком;
отдельная строка-дубль под шапкой больше не выводится.
Провайдер «найти играющий трек» для кнопки мини-плеера
(services/locateService). Если трек скрыт поиском — фильтр
сбрасывается и строка показывается; отложенный запрос из чужого
плейлиста принимается после монтирования.
ИЗМЕНЕНО (сортировка):
· в шторке больше нет «По альбому» и «По дате добавления»
(состав пунктов задаёт utils/sorters.trackSortOptions);
· добавлено «Вперемешку»: сид перестановки живёт в ui.sortSeed и
меняется ТОЛЬКО по тапу пользователя. Поэтому батч тегов, тик
плеера и возврат на экран не перетасовывают список под пальцем;
повторный тап по «Вперемешку» = новая перестановка;
· сид передаётся в makeSort пятым аргументом и добавлен в селектор
подписки — иначе смена перестановки не перерисовывала бы список;
· при новой перестановке прокрутка сбрасывается в начало:
восстановленный offset показывал бы случайную середину.
ИЗМЕНЕНО (иконки): кнопка сортировки — icon('filter') (воронка)
вместо icon('settings'); шестерёнка осталась только у вкладки
«Настройки». Классы, data-атрибуты и обработчик не менялись.
ИЗМЕНЕНО (партия U1b-2): оба селектора по id (обложки списка и
подсказки поиска) экранируются ОБЩИМ cssEscape из helpers —
fallback для старых WebView без CSS.escape, поведение 1:1.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import player from '../components/player.js';
import fileService from '../services/fileService.js';
import tagService from '../services/tagService.js';
import locateService from '../services/locateService.js';
import VirtualList from '../components/virtualList.js';
import { trackRow, searchRowHtml } from '../components/trackCard.js';
import { createTrackList } from '../components/trackList.js';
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
import { $, esc, debounce, fmtTime, cssEscape } from '../utils/helpers.js';
import { t } from '../utils/strings.js';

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
        /* «Вперемешку»: каждый тап просит новую перестановку. */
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
    onPick: tr => { player.setQueue([tr.id], tr.id); router.navigate('/track/' + tr.id); }
  });
  $('[data-libtop]', view).prepend(sb.el);
  let visible = [];
  function compute() {
    const { search, sort, sortDir, sortSeed } = ui();
    let tracks = lib().tracks;
    if (search.trim()) tracks = tracks.filter(tr => matchesQuery(search, tr.title, tr.artist, tr.album));
    visible = tracks.slice().sort(makeSort(TRACK_CMP, sort, sortDir, 'title', sortSeed));
  }
  /* ---------- ленивые обложки (единый конвейер) ---------- */
  const covers = createCoverLoader({
    onPaint: (tr, url) => {
      const el = listEl.querySelector(`[data-id="${cssEscape(tr.id)}"] [data-cover]`);
      if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
    }
  });
  const vlist = new VirtualList(listEl, tr => {
    const p = pl();
    return trackRow(tr, { url: covers.urlFor(tr), current: p.currentId === tr.id, playing: p.playing });
  }, { keyOf: tr => tr.id });
  vlist.onPaint = items => covers.load(items);
  /* ---------- поведение списка (единый контроллер) ---------- */
  const list = createTrackList(listEl, {
    onActivate: id => {
      if (!id) return;
      if (pl().currentId === id) player.playPause();
      else player.setQueue(visible.map(x => x.id), id);
    },
    onMore: btn => {
      const tr = store.findTrack(btn.dataset.more);
      if (tr) openTrackMenu(tr);
    },
    playing: { mode: 'inline', beforeSel: '.track-dur' },
    /* Само-лечение отозванного/битого objectURL. */
    onCoverError: id => {
      const tr = store.findTrack(id);
      if (!tr) return false;
      const ok = covers.retry(tr);
      if (ok) console.warn('[Library] битый URL обложки, перезапрашиваю:', tr.name);
      return ok;
    },
  });
  let lastBanner = '';
  function updateBanner() {
    const sp = scanProgress(lib().scan);
    const sig = `${sp.active}|${sp.status}|${sp.done}|${sp.total}`;
    if (sig === lastBanner) return;
    lastBanner = sig;
    $('[data-banner]', view).classList.toggle('hidden', !sp.active);
    if (!sp.active) return;
    $('[data-banner-label]', view).textContent = t(sp.status === 'reading' ? 'library.scan.reading' : 'library.scan.scanning');
    $('[data-banner-num]', view).textContent = `${sp.done}/${sp.total}`;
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
    const showEmpty = visible.length === 0 && !sp.active;
    listEl.classList.toggle('hidden', showEmpty);
    emptyEl.classList.toggle('hidden', !showEmpty);
    const sig = showEmpty ? `${total}|${search}|${sp.status}` : '';
    if (showEmpty && sig !== lastEmptySig) {
      lastEmptySig = sig;
      if (total || search) {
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
        /* Пустая библиотека: маяк + иконка-действие, без текста. */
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
  /* ---------- «Найти играющий трек» (кнопка мини-плеера) ---------- */
  function locate(id) {
    if (!id || !alive) return false;
    if (!lib().tracks.some(tr => tr.id === id)) return false;
    let idx = visible.findIndex(tr => tr.id === id);
    if (idx < 0) {
      /* Трек есть в библиотеке, но скрыт поиском — сбрасываем фильтр. */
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
    s => [s.library.tracks, s.library.scan.status, s.library.scan.done,
      s.ui.search, s.ui.sort, s.ui.sortDir, s.ui.sortSeed]);
  refresh();
  /* Отложенный запрос: пришли из плейлиста, где трека не было. */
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
    list.destroy();
    vlist.destroy();
    sb.destroy();
    covers.destroy();
    bannerBar.destroy();
  };
}
// TODO: Future Enhancement — режим множественного выбора (пакетные теги/коллекции).
export default { mount };