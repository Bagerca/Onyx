// js/views/collections/listView.js
/* ============================================================
ONYX · Коллекции: список альбомов + список исполнителей.
Режим — store.ui.colMode ('albums' | 'artists'), переключатель
segmented над сеткой. Альбомы — персистентные коллекции;
исполнители — производный индекс collectionService.artists()
(автор + feat), карточки те же .col-card (квадрат со скруглением).
АВАТАРЫ: карточки и подсказки исполнителей тянут картинку,
названную именем артиста, из папки музыки (artistAvatarService);
нет файла — плейсхолдер user, копирование имени доступно в профиле.
Поиск/сортировка/обложки/пустые состояния — общие компоненты.
Импорт по тегам: merge-результат {created, updated, added}.
Пустые списки — purely graphical: только маяк, без заголовков.
ОБЪЕДИНЁННЫЕ ПРОФИЛИ.
· карточка объединённого профиля — ДВОЙНАЯ обложка (.is-duo):
передний аватар (.col-card-front) + задний аватар второго имени
(.col-card-back); нет второго арта — пустая пластина, как у
альбома. Бейдж «N» с aria/title «N профилей»;
· передний аватар перебирает имена участников; нет ни одного —
обложка трека группы; задний — второй найденный аватар;
· поиск и подсказки находят по ЛЮБОМУ имени участника
(ARTIST_RULES + names в фильтре);
· меню карточки: «Объединить с…» / «Объединить ещё…» (mergeDialog);
· событие 'onyx:artists-changed' сбрасывает кэш задних обложек и
перерисовывает сетку (отписка в cleanup).

ИЗМЕНЕНО (сортировка):
· «Вперемешку» добавлено в ОБА набора пунктов — альбомы и
исполнители. Сиды независимы (ui.colSortSeed / ui.artistSortSeed):
перетасовка альбомов не трогает порядок исполнителей;
· сид меняется только по тапу пользователя и передаётся в makeSort
пятым аргументом; оба сида добавлены в селектор подписки;
· при новой перестановке скролл сетки сбрасывается в начало.
============================================================ */
import store from '../../store.js';
import router from '../../router.js';
import collectionService from '../../services/collectionService.js';
import artistAvatarService from '../../services/artistAvatarService.js';
import perf from '../../utils/perf.js';
import { searchRowHtml } from '../../components/trackCard.js';
import { renderEmpty } from '../../components/emptyState.js';
import { openModal, sheetMenu, confirmDialog, toast } from '../../components/modal.js';
import { openSortSheet } from '../../components/sortSheet.js';
import { openCollectionForm } from '../../components/collectionPicker.js';
import { createSearchBar } from '../../components/searchBar.js';
import { createPool } from '../../utils/pool.js';
import { COLLECTION_CMP, ARTIST_CMP, makeSort, collectionSortOptions, artistSortOptions, SHUFFLE_KEY } from '../../utils/sorters.js';
import { newShuffleSeed } from '../../utils/shuffle.js';
import { COLLECTION_RULES, ARTIST_RULES, rankSearch, matchesQuery } from '../../utils/search.js';
import { icon } from '../../utils/icons.js';
import { $, esc, debounce, fmtTime } from '../../utils/helpers.js';
import { t, plural } from '../../utils/strings.js';
import { artistLabel, playCollectionTracks } from './shared.js';
import { openMergeDialog } from './mergeDialog.js';

/* Имена группы для перебора аватаров (первичное — первым). */
const namesOf = g => (g.merged && Array.isArray(g.names) && g.names.length) ? g.names : [g.name];

export function mountList(outlet) {
  const ui = () => store.get().ui;
  const mode = () => (ui().colMode === 'artists' ? 'artists' : 'albums');
  const ddCovers = new Map();   // id → передняя обложка/аватар
  const ddBacks = new Map();    // id объединённой группы → задний аватар
  let alive = true, paintToken = 0;

  const view = document.createElement('section');
  view.className = 'view';
  view.innerHTML = `
<div class="lib-top" data-libtop>
<button class="icon-btn" data-sort title="${esc(t('sort.title'))}">${icon('settings')}</button>
<button class="icon-btn" data-import title="${esc(t('collections.import'))}">${icon('download')}</button>
<button class="icon-btn" data-create title="${esc(t('collections.create'))}">${icon('plus')}</button>
</div>
<div class="segmented col-modes" data-modes role="group" aria-label="${esc(t('collections.title'))}">
<button type="button" data-mode="albums">${icon('disc')}<span class="seg-label">${esc(t('collections.mode.albums'))}</span></button>
<button type="button" data-mode="artists">${icon('user')}<span class="seg-label">${esc(t('collections.mode.artists'))}</span></button>
</div>
<button class="chip filter-chip hidden" data-filterchip>${icon('search')}<span data-filterlabel></span>${icon('close')}</button>
<div class="view-scroll"><div class="col-grid" data-grid></div><div class="empty hidden" data-empty></div></div>`;
  outlet.appendChild(view);

  const grid = $('[data-grid]', view), emptyEl = $('[data-empty]', view);
  const scrollEl = $('.view-scroll', view);
  const importBtn = $('[data-import]', view), createBtn = $('[data-create]', view);
  const loader = createPool(perf.caps().coversConcurrency);

  /* Новая перестановка — в начало: восстановленный offset показывал бы
     случайную середину нового порядка. */
  function resetScroll() {
    if (!scrollEl) return;
    try { scrollEl.scrollTop = 0; }
    catch (e) { console.warn('[Collections] scrollTop', e && e.message); }
  }

  /* Обложка карточки: альбом → обложка коллекции; артист → первый
     найденный аватар участников, у объединённой группы без аватаров —
     обложка трека. Задняя обложка — второй найденный аватар. */
  async function artistFrontUrl(g) {
    for (const name of namesOf(g)) {
      try {
        const url = await artistAvatarService.avatarUrl(name);
        if (url) return url;
      } catch (e) { console.warn('[Collections] аватар:', name, e && e.message); }
    }
    if (g.merged) {
      try { return await collectionService.coverUrl(g); }
      catch (e) { console.warn('[Collections] обложка группы:', g.name, e && e.message); }
    }
    return null;
  }

  async function artistBackUrl(g) {
    if (!g.merged) return null;
    let skippedFirst = false;
    for (const name of namesOf(g)) {
      try {
        const url = await artistAvatarService.avatarUrl(name);
        if (url) {
          if (!skippedFirst) { skippedFirst = true; continue; }
          return url;
        }
      } catch (e) { console.warn('[Collections] задний аватар:', name, e && e.message); }
    }
    return null;
  }

  const coverOf = it => (mode() === 'albums' ? collectionService.coverUrl(it) : artistFrontUrl(it));

  const sb = createSearchBar({
    placeholder: t('collections.search'),
    value: ui().colSearch,
    suggest: q => rankSearch(
      mode() === 'albums' ? collectionService.list() : collectionService.artists(),
      q, mode() === 'albums' ? COLLECTION_RULES : ARTIST_RULES, { limit: 5 }
    ),
    renderRow: (it, active) => {
      if (mode() === 'albums') {
        const { count, duration } = collectionService.totals(it);
        return searchRowHtml({
          id: it.id, active,
          cover: icon('disc'),
          title: it.name,
          sub: `${esc(artistLabel(collectionService.tracksOf(it)))} · ${count} ${plural('tracks', count)}`,
          dur: duration,
        });
      }
      return searchRowHtml({
        id: it.id, active,
        cover: icon('user'),
        title: it.name,
        sub: esc(t('artists.roles', { main: it.mainCount, feat: it.featCount })),
        dur: it.duration,
      });
    },
    paintRow: async (it, listEl) => {
      let url = ddCovers.get(it.id);
      if (!url) { url = await coverOf(it); if (url) ddCovers.set(it.id, url); }
      const el = listEl.querySelector(`[data-scover="${CSS.escape(it.id)}"]`);
      if (url && el) el.innerHTML = `<img src="${url}" alt="">`;
    },
    onSearch: q => store.setUi({ colSearch: q }),
    onPick: it => {
      if (mode() === 'albums') router.navigate('/collections/' + it.id);
      else router.navigate('/artists/' + encodeURIComponent(it.key));
    }
  });
  $('[data-libtop]', view).prepend(sb.el);
  $('[data-filterchip]', view).addEventListener('click', () => sb.clear());

  $('[data-modes]', view).addEventListener('click', e => {
    const b = e.target.closest('[data-mode]');
    if (!b || b.dataset.mode === mode()) return;
    store.setUi({ colMode: b.dataset.mode });
  });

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

  function cardHtml(it) {
    const cached = ddCovers.get(it.id);
    const coverInner = cached ? `<img src="${cached}" alt="" loading="lazy">` : icon(mode() === 'albums' ? 'disc' : 'user');
    if (mode() === 'albums') {
      const { count, duration } = collectionService.totals(it);
      return `
<article class="col-card" data-cid="${esc(it.id)}" role="button" tabindex="0">
<div class="col-card-cover" data-ccover="${esc(it.id)}">${coverInner}</div>
<div class="col-card-body">
<div class="col-card-name">${esc(it.name)}</div>
<div class="col-card-artist">${esc(artistLabel(collectionService.tracksOf(it)))}</div>
<div class="col-card-meta">${count} ${plural('tracks', count)} · ${fmtTime(duration)}</div>
</div>
<button class="icon-btn col-card-more" data-cmore="${esc(it.id)}" aria-label="menu">${icon('more')}</button>
</article>`;
    }
    /* Объединённый профиль: двойная обложка + бейдж числа профилей. */
    const merged = !!it.merged;
    const n = it.memberCount || (it.keys || []).length || 2;
    const backUrl = ddBacks.get(it.id);
    const duoLabel = `${n} ${plural('profiles', n)}`;
    const coverBlock = merged
      ? `
<div class="col-card-cover is-duo" data-ccover="${esc(it.id)}">
<span class="col-card-back" data-cback="${esc(it.id)}" aria-hidden="true">${backUrl ? `<img src="${backUrl}" alt="" loading="lazy">` : ''}</span>
<span class="col-card-front" data-cfront="${esc(it.id)}">${coverInner}</span>
<span class="col-duo-badge" title="${esc(duoLabel)}" aria-label="${esc(duoLabel)}">${icon('user')}<span>${n}</span></span>
</div>`
      : `<div class="col-card-cover" data-ccover="${esc(it.id)}">${coverInner}</div>`;
    return `
<article class="col-card is-artist" data-akey="${esc(it.key)}" data-aid="${esc(it.id)}" role="button" tabindex="0">
${coverBlock}
<div class="col-card-body">
<div class="col-card-name">${esc(it.name)}</div>
<div class="col-card-artist">${esc(t('artists.roles', { main: it.mainCount, feat: it.featCount }))}</div>
<div class="col-card-meta">${it.count} ${plural('tracks', it.count)} · ${fmtTime(it.duration)}</div>
</div>
<button class="icon-btn col-card-more" data-amore="${esc(it.key)}" aria-label="menu">${icon('more')}</button>
</article>`;
  }

  let lastEmptySig = '';
  function paint() {
    if (!alive) return;
    const token = ++paintToken;
    loader.clear();
    const m = mode();
    $('[data-modes]', view).querySelectorAll('[data-mode]').forEach(b => {
      const on = b.dataset.mode === m;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    importBtn.classList.toggle('hidden', m !== 'albums');
    createBtn.classList.toggle('hidden', m !== 'albums');

    const items = compute();
    const q = ui().colSearch;
    const chip = $('[data-filterchip]', view);
    chip.classList.toggle('hidden', !q);
    if (q) $('[data-filterlabel]', view).textContent = t('search.filter', { q });
    sb.setValue(q);

    grid.innerHTML = items.map(cardHtml).join('');
    const showEmpty = items.length === 0;
    grid.classList.toggle('hidden', showEmpty);
    emptyEl.classList.toggle('hidden', !showEmpty);
    const sig = showEmpty ? `${m}|${q || 'empty'}` : '';
    if (showEmpty && sig !== lastEmptySig) {
      lastEmptySig = sig;
      /* Пусто: только маяк. Поиск сохраняет пояснение. */
      if (m === 'artists') {
        renderEmpty(emptyEl, q
          ? { icon: 'user', title: t('library.noResults'), text: t('library.noResultsText') }
          : { icon: 'user', beacon: true });
      } else {
        renderEmpty(emptyEl, q
          ? { icon: 'disc', title: t('library.noResults'), text: t('library.noResultsText') }
          : { icon: 'disc', beacon: true });
      }
    } else if (!showEmpty) lastEmptySig = '';

    for (const it of items) {
      if (!ddCovers.has(it.id)) {
        loader.push(
          () => coverOf(it),
          url => {
            if (!alive || token !== paintToken) return;
            ddCovers.set(it.id, url || null);
            if (!url) return;
            /* У двойной обложки красим ПЕРЕДНИЙ слот, не весь контейнер. */
            const sel = (m === 'artists' && it.merged)
              ? `[data-cfront="${CSS.escape(it.id)}"]`
              : `[data-ccover="${CSS.escape(it.id)}"]`;
            const el = grid.querySelector(sel);
            if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
          }
        );
      }
      if (m === 'artists' && it.merged && !ddBacks.has(it.id)) {
        loader.push(
          () => artistBackUrl(it),
          url => {
            if (!alive || token !== paintToken) return;
            ddBacks.set(it.id, url || null);
            if (!url) return;
            const el = grid.querySelector(`[data-cback="${CSS.escape(it.id)}"]`);
            if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
          }
        );
      }
    }
  }
  const paintDebounced = debounce(paint, 150);

  function openImport() {
    const body = document.createElement('div');
    body.className = 'form-grid';
    body.innerHTML = `
<label class="field"><span class="field-label">${esc(t('collections.importBy'))}</span>
<select class="select" data-field><option value="album">${esc(t('collections.group.album'))}</option><option value="artist">${esc(t('collections.group.artist'))}</option></select></label>
<label class="field"><span class="field-label">${esc(t('collections.importMin'))}</span>
<input class="input" data-min type="number" min="1" max="50" value="2"></label>
<p class="muted form-full form-hint">${esc(t('collections.importHint'))}</p>`;
    openModal({
      title: t('collections.import'), body,
      actions: [
        { label: t('common.cancel'), kind: 'ghost' },
        {
          label: t('collections.importRun'), kind: 'primary', onClick: async close => {
            try {
              const res = await collectionService.importByTag(
                body.querySelector('[data-field]').value,
                Number(body.querySelector('[data-min]').value) || 2
              );
              close();
              const created = res.created || 0, updated = res.updated || 0, added = res.added || 0;
              let msg;
              if (created && updated) msg = t('collections.imported', { n: created }) + ' · ' + t('collections.importMerged', { n: updated, added });
              else if (created) msg = t('collections.imported', { n: created });
              else if (updated) msg = t('collections.importMerged', { n: updated, added });
              else msg = t('collections.importNone');
              toast(msg, (created || updated) ? 'success' : 'info');
              paint();
            } catch (e) {
              console.error('[Collections] импорт не удался', e);
              toast(t('collections.importNone'), 'error');
            }
          }
        }
      ]
    });
  }

  function openMenu(cid) {
    const c = collectionService.get(cid); if (!c) return;
    sheetMenu({
      title: c.name,
      items: [
        { icon: 'play', label: t('collections.play'), onClick: () => playCollectionTracks(c) },
        { icon: 'edit', label: t('collections.edit'), onClick: () => openCollectionForm({ collection: c, onSaved: paint }) },
        { icon: 'chevronRight', label: t('collections.open'), onClick: () => router.navigate('/collections/' + cid) },
        {
          icon: 'trash', label: t('common.delete'), danger: true, onClick: async () => {
            const ok = await confirmDialog({ title: t('collections.delete'), text: t('collections.deleteConfirm', { name: c.name }), confirmLabel: t('common.delete'), danger: true });
            if (!ok) return;
            const removed = await collectionService.remove(cid);
            paint();
            toast(t('collections.deleted'), 'info', 6000, { label: t('toast.undo'), onClick: async () => { await collectionService.restore(removed); paint(); } });
          }
        }
      ]
    });
  }

  function openArtistMenu(key) {
    const g = collectionService.artistByKey(key); if (!g) return;
    sheetMenu({
      title: g.name,
      items: [
        { icon: 'play', label: t('collections.play'), onClick: () => playCollectionTracks(g) },
        { icon: 'shuffle', label: t('collections.shuffle'), onClick: () => playCollectionTracks(g, { shuffle: true }) },
        { icon: 'chevronRight', label: t('collections.open'), onClick: () => router.navigate('/artists/' + encodeURIComponent(g.key)) },
        {
          icon: 'plus',
          label: g.merged ? t('artists.mergeMore') : t('artists.mergeWith'),
          onClick: () => openMergeDialog(g, { onMerged: () => paint() }),
        },
      ]
    });
  }

  createBtn.addEventListener('click', () => openCollectionForm({ onSaved: paint }));
  importBtn.addEventListener('click', openImport);

  $('[data-sort]', view).addEventListener('click', () => {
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
  });

  grid.addEventListener('click', e => {
    const cmore = e.target.closest('[data-cmore]');
    if (cmore) { e.stopPropagation(); openMenu(cmore.dataset.cmore); return; }
    const amore = e.target.closest('[data-amore]');
    if (amore) { e.stopPropagation(); openArtistMenu(amore.dataset.amore); return; }
    const card = e.target.closest('[data-cid]');
    if (card) { router.navigate('/collections/' + card.dataset.cid); return; }
    const acard = e.target.closest('[data-akey]');
    if (acard) router.navigate('/artists/' + encodeURIComponent(acard.dataset.akey));
  });
  grid.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('button')) return;
    const card = e.target.closest('[data-cid]');
    if (card) { e.preventDefault(); router.navigate('/collections/' + card.dataset.cid); return; }
    const acard = e.target.closest('[data-akey]');
    if (acard) { e.preventDefault(); router.navigate('/artists/' + encodeURIComponent(acard.dataset.akey)); }
  });

  const un = store.subscribe(['collections', 'library', 'ui'], paintDebounced,
    s => [s.collections, s.library.tracks, s.ui.colSearch, s.ui.colSort, s.ui.colSortDir, s.ui.colSortSeed,
      s.ui.colMode, s.ui.artistSort, s.ui.artistSortDir, s.ui.artistSortSeed]);

  /* Объединение/разъединение профилей: задние обложки могли поменяться. */
  const onArtistsChanged = () => { ddBacks.clear(); paintDebounced(); };
  window.addEventListener('onyx:artists-changed', onArtistsChanged);

  paint();

  return () => {
    alive = false;
    un();
    sb.destroy();
    loader.clear();
    window.removeEventListener('onyx:artists-changed', onArtistsChanged);
  };
}

export default { mountList };