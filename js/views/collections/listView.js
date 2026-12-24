// js/views/collections/listView.js
/* ============================================================
ONYX · Коллекции: список альбомов + исполнителей — ОРКЕСТРАТОР.
Режим — store.ui.colMode ('albums' | 'artists'), переключатель
segmented над сеткой. Альбомы — персистентные коллекции;
исполнители — производный индекс collectionService.artists().
Модули экрана:
list/dom.js              разметка + refs (классы 1:1)
components/collectionCard.js  разметка карточек (канон, как trackCard)
list/covers.js           pool + кэши обложек + передний/задний арт
list/search.js           searchBar + подсказки (общий кэш обложек)
importDialog.js          «Собрать по тегам»
cardMenus.js             меню карточек альбома / исполнителя
services/artistAvatarService.resolveGroup  общий перебор имён
Здесь остались: режим, compute() (фильтр+сортировка), paint()
(сетка + empty-сигнатуры), шторка сортировки с сидами,
делегирование сетки, подписки и cleanup.

НОВОЕ (МЯГКИЙ УХОД ПОД ПЕРЕКЛЮЧАТЕЛЕМ). Сетка живёт в обычном
.view-scroll (без виртуализации), и её верхняя кромка под
segmented «Альбомы / Исполнители» была ЖЁСТКИМ срезом: карточка,
уезжающая под переключатель, обрезалась ровно пополам — тот же
дефект, что уже вылечен у строк библиотеки. Теперь скроллер
получает ОБЩИЙ драйвер components/scrollFade.js: полоса
растворения пропорциональна прокрутке, на нуле маска снята
(первая карточка плотная), нижняя кромка гасится тем же правилом
у хотбара. Владелец правила один на приложение — VirtualList
использует тот же модуль, второй копии нет.
Драйвер живёт ровно столько, сколько экран: destroy() в cleanup
снимает слушатели, наблюдатель, probe и инлайн-переменные.

ПОВЕДЕНИЕ НЕ МЕНЯЛОСЬ:
· «Вперемешку» детерминировано, сиды альбомов и исполнителей
независимы и меняются ТОЛЬКО по тапу; новая перестановка
сбрасывает прокрутку в начало;
· пустые списки — purely graphical (маяк), поиск сохраняет
пояснение; empty перерисовывается только при смене сигнатуры;
· 'onyx:artists-changed' сбрасывает кэш задних обложек и
перерисовывает сетку.
============================================================ */
import store from '../../store.js';
import router from '../../router.js';
import collectionService from '../../services/collectionService.js';
import { renderEmpty } from '../../components/emptyState.js';
import { openSortSheet } from '../../components/sortSheet.js';
import { openCollectionForm } from '../../components/collectionPicker.js';
import { albumCardHtml, artistCardHtml } from '../../components/collectionCard.js';
import { createScrollFade } from '../../components/scrollFade.js';
import { COLLECTION_CMP, ARTIST_CMP, makeSort, collectionSortOptions, artistSortOptions, SHUFFLE_KEY } from '../../utils/sorters.js';
import { newShuffleSeed } from '../../utils/shuffle.js';
import { matchesQuery } from '../../utils/search.js';
import { debounce } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';
import { artistLabel } from './shared.js';
import { buildListDom } from './list/dom.js';
import { createCardCovers } from './list/covers.js';
import { createCollectionSearch } from './list/search.js';
import { openImportDialog } from './importDialog.js';
import { openAlbumCardMenu, openArtistCardMenu } from './cardMenus.js';

export function mountList(outlet) {
  const ui = () => store.get().ui;
  const mode = () => (ui().colMode === 'artists' ? 'artists' : 'albums');
  let alive = true;
  let lastEmptySig = '';

  const { el: view, refs } = buildListDom();
  outlet.appendChild(view);

  /* Мягкий уход сетки под переключателем и у хотбара (общий модуль). */
  const fade = createScrollFade(refs.scroll);

  /* Новая перестановка — в начало: восстановленный offset показывал бы
     случайную середину нового порядка. */
  function resetScroll() {
    if (!refs.scroll) return;
    try { refs.scroll.scrollTop = 0; }
    catch (e) { console.warn('[Collections] scrollTop', e && e.message); }
  }

  /* ---------- обложки и поиск ---------- */
  const covers = createCardCovers({ grid: refs.grid, getMode: mode });
  const sb = createCollectionSearch({
    value: ui().colSearch,
    getMode: mode,
    covers,
    onSearch: q => store.setUi({ colSearch: q }),
    onPick: it => {
      if (mode() === 'albums') router.navigate('/collections/' + it.id);
      else router.navigate('/artists/' + encodeURIComponent(it.key));
    },
  });
  refs.libTop.prepend(sb.el);

  /* ---------- режим ---------- */
  const onModes = e => {
    const b = e.target.closest('[data-mode]');
    if (!b || b.dataset.mode === mode()) return;
    store.setUi({ colMode: b.dataset.mode });
  };
  refs.modes.addEventListener('click', onModes);

  /* ---------- фильтр + сортировка ---------- */
  function compute() {
    const q = ui().colSearch;
    if (mode() === 'albums') {
      let cols = collectionService.list();
      if (q.trim()) cols = cols.filter(c => matchesQuery(q, c.name, c.description || ''));
      return cols.slice().sort(makeSort(COLLECTION_CMP, ui().colSort, ui().colSortDir, 'created', ui().colSortSeed));
    }
    let gs = collectionService.artists();
    if (q.trim()) gs = gs.filter(g => matchesQuery(q, g.name, (g.names || []).join(' '), g.description || ''));
    return gs.slice().sort(makeSort(ARTIST_CMP, ui().artistSort, ui().artistSortDir, 'tracks', ui().artistSortSeed));
  }

  /* Данные для фабрики карточек: разметку рисует collectionCard. */
  function cardHtml(it) {
    if (mode() === 'albums') {
      const { count, duration } = collectionService.totals(it);
      return albumCardHtml(it, {
        url: covers.urlFor(it),
        artist: artistLabel(collectionService.tracksOf(it)),
        count,
        duration,
      });
    }
    return artistCardHtml(it, { url: covers.urlFor(it), backUrl: covers.backFor(it) });
  }

  /* ---------- отрисовка экрана ---------- */
  function paint() {
    if (!alive) return;
    const m = mode();
    refs.modes.querySelectorAll('[data-mode]').forEach(b => {
      const on = b.dataset.mode === m;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    refs.importBtn.classList.toggle('hidden', m !== 'albums');
    refs.createBtn.classList.toggle('hidden', m !== 'albums');

    const items = compute();
    const q = ui().colSearch;
    sb.setValue(q);
    refs.grid.innerHTML = items.map(cardHtml).join('');

    const showEmpty = items.length === 0;
    refs.grid.classList.toggle('hidden', showEmpty);
    refs.empty.classList.toggle('hidden', !showEmpty);
    const sig = showEmpty ? `${m}|${q || 'empty'}` : '';
    if (showEmpty && sig !== lastEmptySig) {
      lastEmptySig = sig;
      /* Пусто: только маяк. Поиск сохраняет пояснение. */
      if (m === 'artists') {
        renderEmpty(refs.empty, q
          ? { icon: 'user', title: t('library.noResults'), text: t('library.noResultsText') }
          : { icon: 'user', beacon: true });
      } else {
        renderEmpty(refs.empty, q
          ? { icon: 'disc', title: t('library.noResults'), text: t('library.noResultsText') }
          : { icon: 'disc', beacon: true });
      }
    } else if (!showEmpty) lastEmptySig = '';

    covers.paint(items);
    /* Состав сменился → высота контента другая: пересчитываем полосу. */
    fade.refresh(true);
  }
  const paintDebounced = debounce(paint, 150);

  /* ---------- действия шапки ---------- */
  const onCreate = () => openCollectionForm({ onSaved: paint });
  const onImport = () => openImportDialog({ onImported: paint });
  refs.createBtn.addEventListener('click', onCreate);
  refs.importBtn.addEventListener('click', onImport);

  const onSort = () => {
    if (mode() === 'albums') {
      openSortSheet({
        title: t('sort.title'), options: collectionSortOptions(), value: ui().colSort, dir: ui().colSortDir,
        onChange: ({ key, dir }) => {
          const patch = { colSort: key, colSortDir: dir };
          if (key === SHUFFLE_KEY) {
            patch.colSortSeed = newShuffleSeed();
            resetScroll();
            console.log('[Collections] альбомы вперемешку, сид:', patch.colSortSeed);
          } else {
            console.log('[Collections] сортировка альбомов:', key, dir);
          }
          store.setUi(patch);
        }
      });
    } else {
      openSortSheet({
        title: t('sort.title'), options: artistSortOptions(), value: ui().artistSort, dir: ui().artistSortDir,
        onChange: ({ key, dir }) => {
          const patch = { artistSort: key, artistSortDir: dir };
          if (key === SHUFFLE_KEY) {
            patch.artistSortSeed = newShuffleSeed();
            resetScroll();
            console.log('[Collections] исполнители вперемешку, сид:', patch.artistSortSeed);
          } else {
            console.log('[Collections] сортировка исполнителей:', key, dir);
          }
          store.setUi(patch);
        }
      });
    }
  };
  refs.sort.addEventListener('click', onSort);

  /* ---------- делегирование сетки ---------- */
  const onGridClick = e => {
    const cmore = e.target.closest('[data-cmore]');
    if (cmore) {
      e.stopPropagation();
      openAlbumCardMenu(collectionService.get(cmore.dataset.cmore), { onChanged: paint });
      return;
    }
    const amore = e.target.closest('[data-amore]');
    if (amore) {
      e.stopPropagation();
      openArtistCardMenu(collectionService.artistByKey(amore.dataset.amore), { onMerged: paint });
      return;
    }
    const card = e.target.closest('[data-cid]');
    if (card) { router.navigate('/collections/' + card.dataset.cid); return; }
    const acard = e.target.closest('[data-akey]');
    if (acard) router.navigate('/artists/' + encodeURIComponent(acard.dataset.akey));
  };
  const onGridKey = e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('button')) return;
    const card = e.target.closest('[data-cid]');
    if (card) { e.preventDefault(); router.navigate('/collections/' + card.dataset.cid); return; }
    const acard = e.target.closest('[data-akey]');
    if (acard) { e.preventDefault(); router.navigate('/artists/' + encodeURIComponent(acard.dataset.akey)); }
  };
  refs.grid.addEventListener('click', onGridClick);
  refs.grid.addEventListener('keydown', onGridKey);

  const un = store.subscribe(['collections', 'library', 'ui'], paintDebounced,
    s => [s.collections, s.library.tracks, s.ui.colSearch, s.ui.colSort, s.ui.colSortDir, s.ui.colSortSeed,
      s.ui.colMode, s.ui.artistSort, s.ui.artistSortDir, s.ui.artistSortSeed]);

  /* Объединение/разъединение профилей: задние обложки могли поменяться. */
  const onArtistsChanged = () => { covers.invalidateBacks(); paintDebounced(); };
  window.addEventListener('onyx:artists-changed', onArtistsChanged);

  paint();
  console.log('[Collections] список открыт (дом/карточки/обложки/поиск/диалоги вынесены; мягкий уход сетки)');

  // TODO: Future Enhancement — множественный выбор карточек (пакетные действия).
  return () => {
    alive = false;
    un();
    fade.destroy();
    sb.destroy();
    covers.destroy();
    window.removeEventListener('onyx:artists-changed', onArtistsChanged);
    refs.modes.removeEventListener('click', onModes);
    refs.createBtn.removeEventListener('click', onCreate);
    refs.importBtn.removeEventListener('click', onImport);
    refs.sort.removeEventListener('click', onSort);
    refs.grid.removeEventListener('click', onGridClick);
    refs.grid.removeEventListener('keydown', onGridKey);
  };
}

export default { mountList };