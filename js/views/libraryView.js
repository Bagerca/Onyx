/* ============================================================
ONYX · Библиотека.
ОПТИМИЗАЦИЯ: refresh с debounce 120 мс (во время скана раньше
сортировался весь массив на каждый батч из 6 треков), подписка
на плеер — с селектором, обложки грузятся лениво для видимых
строк и только с ограниченным параллелизмом.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import player from '../components/player.js';
import fileService from '../services/fileService.js';
import tagService from '../services/tagService.js';
import perf from '../utils/perf.js';
import VirtualList from '../components/virtualList.js';
import { trackRow, coverHtml } from '../components/trackCard.js';
import { sheetMenu, openModal } from '../components/modal.js';
import { openSortSheet } from '../components/sortSheet.js';
import { openCollectionPicker } from '../components/collectionPicker.js';
import { createSearchBar } from '../components/searchBar.js';
import { creditsHtml, creditsText } from '../utils/credits.js';
import { icon } from '../utils/icons.js';
import { $, esc, debounce, collator, fmtTime, fmtBytes } from '../utils/helpers.js';
import { t } from '../utils/strings.js';

export function mount(outlet) {
  const ui = () => store.get().ui;
  const lib = () => store.get().library;
  const pl = () => store.get().player;
  const coverUrls = new Map();
  let alive = true;

  const view = document.createElement('section');
  view.className = 'view';
  view.innerHTML = `
<div class="lib-top" data-libtop>
<button class="icon-btn" data-sort aria-label="${esc(t('sort.title'))}" title="${esc(t('sort.title'))}">${icon('settings')}</button>
</div>
<div class="scan-banner hidden" data-banner>
<div class="scan-banner-top"><span class="loader-squares"><i></i><i></i><i></i></span><span data-banner-label></span><span class="num" data-banner-num></span></div>
<div class="scan-bar"><i data-banner-bar></i></div>
</div>
<button class="chip filter-chip hidden" data-filterchip>${icon('search')}<span data-filterlabel></span>${icon('close')}</button>
<div class="vlist" data-list></div>
<div class="empty hidden" data-empty></div>`;
  outlet.appendChild(view);
  const listEl = $('[data-list]', view), emptyEl = $('[data-empty]', view);

  const TEXT_DIR = { asc: t('sort.text.asc'), desc: t('sort.text.desc') };
  function sortOptions() {
    return [
      { key: 'title', label: t('library.sort.title'), icon: 'tag', defaultDir: 'asc', dirLabels: TEXT_DIR },
      { key: 'artist', label: t('library.sort.artist'), icon: 'user', defaultDir: 'asc', dirLabels: TEXT_DIR },
      { key: 'album', label: t('library.sort.album'), icon: 'disc', defaultDir: 'asc', dirLabels: TEXT_DIR },
      { key: 'duration', label: t('library.sort.duration'), icon: 'clock', defaultDir: 'asc', dirLabels: { asc: t('sort.dur.asc'), desc: t('sort.dur.desc') } },
      { key: 'added', label: t('library.sort.added'), icon: 'sparkle', defaultDir: 'desc', dirLabels: { asc: t('sort.date.asc'), desc: t('sort.date.desc') } }
    ];
  }
  $('[data-sort]', view).addEventListener('click', () => {
    openSortSheet({
      title: t('sort.title'), options: sortOptions(), value: ui().sort, dir: ui().sortDir,
      onChange: ({ key, dir }) => store.setUi({ sort: key, sortDir: dir })
    });
  });

  function findMatches(q) {
    const needle = q.trim().toLowerCase();
    if (!needle) return { list: [], total: 0 };
    const scored = []; let total = 0;
    for (const tr of lib().tracks) {
      const title = (tr.title || '').toLowerCase(), artist = (tr.artist || '').toLowerCase(), album = (tr.album || '').toLowerCase();
      let score = -1;
      if (title.startsWith(needle)) score = 0; else if (artist.startsWith(needle)) score = 1;
      else if (title.includes(needle)) score = 2; else if (artist.includes(needle)) score = 3; else if (album.includes(needle)) score = 4;
      if (score >= 0) { total++; scored.push({ tr, score }); }
    }
    scored.sort((a, b) => a.score - b.score || collator.compare(a.tr.title, b.tr.title));
    return { list: scored.slice(0, 5).map(x => x.tr), total };
  }

  const sb = createSearchBar({
    placeholder: t('library.search'),
    value: ui().search,
    suggest: findMatches,
    renderRow: (tr, active) => `
<button class="search-item${active ? ' is-active' : ''}" data-sid="${esc(tr.id)}">
<span class="search-cover" data-scover="${esc(tr.id)}">${icon('music')}</span>
<span class="search-meta"><span class="search-title">${esc(tr.title)}</span><span class="search-artist" title="${esc(creditsText(tr))}">${creditsHtml(tr)}</span></span>
<span class="track-dur">${fmtTime(tr.duration)}</span>
</button>`,
    paintRow: async (tr, listEl2) => {
      const url = await tagService.coverUrl(tr);
      const el = listEl2.querySelector(`[data-scover="${CSS.escape(tr.id)}"]`);
      if (url && el) el.innerHTML = `<img src="${url}" alt="">`;
    },
    onSearch: q => store.setUi({ search: q }),
    onPick: tr => { player.setQueue([tr.id], tr.id); router.navigate('/track/' + tr.id); }
  });
  $('[data-libtop]', view).prepend(sb.el);
  $('[data-filterchip]', view).addEventListener('click', () => sb.clear());

  let visible = [];
  let sortKeyCache = null, sortMulCache = 1;
  function compute() {
    const { search, sort, sortDir } = ui();
    let tracks = lib().tracks;
    const q = search.trim().toLowerCase();
    if (q) tracks = tracks.filter(tr => (tr.title + ' ' + tr.artist + ' ' + tr.album).toLowerCase().includes(q));
    const cmp = {
      title: (a, b) => collator.compare(a.title, b.title),
      artist: (a, b) => collator.compare(a.artist || '', b.artist || '') || collator.compare(a.title, b.title),
      album: (a, b) => collator.compare(a.album || '', b.album || '') || collator.compare(a.title, b.title),
      duration: (a, b) => (a.duration || 0) - (b.duration || 0) || collator.compare(a.title, b.title),
      added: (a, b) => (a.addedAt || 0) - (b.addedAt || 0) || collator.compare(a.title, b.title)
    }[sort] || ((a, b) => collator.compare(a.title, b.title));
    sortKeyCache = sort; sortMulCache = sortDir === 'desc' ? -1 : 1;
    visible = tracks.slice().sort((a, b) => sortMulCache * cmp(a, b));
  }

  const vlist = new VirtualList(listEl, tr => {
    const p = pl();
    return trackRow(tr, { url: coverUrls.get(tr.id) || null, current: p.currentId === tr.id, playing: p.playing });
  }, { keyOf: tr => tr.id });

  /* Ленивые обложки: очередь с ограниченным параллелизмом */
  const coverQueue = [];
  let coverActive = 0;
  function pumpCovers() {
    const max = perf.caps().coversConcurrency;
    while (coverActive < max && coverQueue.length) {
      const tr = coverQueue.shift();
      if (!alive || coverUrls.has(tr.id)) continue;
      coverActive++;
      tagService.ensureCover(tr).then(url => {
        coverActive--;
        if (!alive) return;
        coverUrls.set(tr.id, url || null);
        if (url) {
          const el = listEl.querySelector(`[data-id="${CSS.escape(tr.id)}"] [data-cover]`);
          if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
        }
        pumpCovers();
      }).catch(() => { coverActive--; coverUrls.set(tr.id, null); pumpCovers(); });
    }
  }
  vlist.onPaint = items => {
    for (const tr of items) {
      if (coverUrls.has(tr.id)) continue;
      coverUrls.set(tr.id, null);
      coverQueue.push(tr);
    }
    pumpCovers();
  };

  let lastBanner = '';
  function updateBanner() {
    const scan = lib().scan;
    const active = ['scanning', 'reading'].includes(scan.status);
    const sig = `${active}|${scan.status}|${scan.done}|${scan.total}`;
    if (sig === lastBanner) return;
    lastBanner = sig;
    $('[data-banner]', view).classList.toggle('hidden', !active);
    if (!active) return;
    $('[data-banner-label]', view).textContent = t(scan.status === 'reading' ? 'library.scan.reading' : 'library.scan.scanning');
    $('[data-banner-num]', view).textContent = `${scan.done}/${scan.total}`;
    $('[data-banner-bar]', view).style.width = (scan.total ? Math.round(scan.done / scan.total * 100) : 0) + '%';
  }

  let lastEmptySig = '';
  function refresh() {
    if (!alive) return;
    compute();
    const total = lib().tracks.length, search = ui().search;
    const scanning = ['scanning', 'reading'].includes(lib().scan.status);
    const chip = $('[data-filterchip]', view);
    chip.classList.toggle('hidden', !search);
    if (search) $('[data-filterlabel]', view).textContent = t('search.filter', { q: search });
    sb.setValue(search);
    vlist.setItems(visible);
    const showEmpty = visible.length === 0 && !scanning;
    listEl.classList.toggle('hidden', showEmpty);
    emptyEl.classList.toggle('hidden', !showEmpty);
    const sig = showEmpty ? `${total}|${search}|${lib().scan.status}` : '';
    if (showEmpty && sig !== lastEmptySig) {
      lastEmptySig = sig;
      if (total || search) {
        emptyEl.innerHTML = `<div class="empty-art">${icon('search')}</div><div class="empty-title">${esc(t('library.noResults'))}</div><div class="empty-text">${esc(t('library.noResultsText'))}</div>`;
      } else if (lib().scan.status === 'error') {
        emptyEl.innerHTML = `<div class="empty-art" style="color:var(--danger)">${icon('alert')}</div><div class="empty-title">${esc(t('library.error.title'))}</div><div class="empty-text">${esc(lib().scan.error || '')}</div><div class="empty-actions"><button class="btn btn-primary" data-retry>${icon('refresh')}<span>${esc(t('common.retry'))}</span></button></div>`;
        $('[data-retry]', emptyEl).addEventListener('click', () => fileService.pickAndScan());
      } else {
        emptyEl.innerHTML = `<div class="empty-art">${icon('folder')}</div><div class="empty-title">${esc(t('library.empty.title'))}</div><div class="empty-text">${esc(t('library.empty.text'))}</div>
<div class="empty-actions"><button class="btn btn-primary" data-pick2>${icon('folderPlus')}<span>${esc(t('library.empty.pick'))}</span></button></div>`;
        $('[data-pick2]', emptyEl).addEventListener('click', () => fileService.pickAndScan());
      }
    } else if (!showEmpty) lastEmptySig = '';
    updateBanner();
    updatePlayingRows();
  }
  const refreshDebounced = debounce(refresh, 120);

  let lastCur = null, lastPlaying = null;
  function updatePlayingRows() {
    const p = pl();
    if (p.currentId === lastCur && p.playing === lastPlaying) return;
    lastCur = p.currentId; lastPlaying = p.playing;
    listEl.querySelectorAll('.track-row.is-current').forEach(r => { if (r.dataset.id !== p.currentId) r.classList.remove('is-current'); });
    const row = p.currentId && listEl.querySelector(`[data-id="${CSS.escape(p.currentId)}"]`);
    if (row) {
      row.classList.add('is-current');
      let eq = row.querySelector('.eq');
      if (!eq) {
        const tmp = document.createElement('span');
        tmp.innerHTML = '<span class="eq" data-eq><i></i><i></i><i></i><i></i><i></i></span>';
        eq = tmp.firstChild;
        row.insertBefore(eq, row.querySelector('.track-dur'));
      }
      eq.classList.toggle('is-paused', !p.playing);
    }
    listEl.querySelectorAll('.track-row:not(.is-current) .eq').forEach(e => e.remove());
  }

  listEl.addEventListener('click', e => {
    const more = e.target.closest('[data-more]');
    if (more) { e.stopPropagation(); openTrackMenu(more.dataset.more); return; }
    const row = e.target.closest('.track-row');
    if (!row || !row.dataset.id) return;
    const id = row.dataset.id;
    if (pl().currentId === id) player.playPause();
    else player.setQueue(visible.map(x => x.id), id);
  });
  listEl.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { const row = e.target.closest('.track-row'); if (row) { e.preventDefault(); row.click(); } }
  });

  function openTrackMenu(id) {
    const tr = store.findTrack(id); if (!tr) return;
    sheetMenu({
      title: tr.title,
      items: [
        { icon: 'play', label: t('menu.openPlayer'), onClick: () => router.navigate('/track/' + id) },
        { icon: 'next', label: t('menu.playNext'), onClick: () => player.playNext(id) },
        { icon: 'queue', label: t('menu.addToQueue'), onClick: () => player.addToQueue(id) },
        { icon: 'plus', label: t('collections.addTo'), onClick: () => openCollectionPicker([id]) },
        { icon: 'tag', label: t('menu.editTags'), onClick: () => router.navigate('/editor/' + id) },
        { icon: 'scissors', label: t('menu.trim'), onClick: () => router.navigate('/trim/' + id) },
        { icon: 'info', label: t('menu.details'), onClick: () => openDetails(tr) }
      ]
    });
  }

  async function openDetails(tr) {
    const url = await tagService.ensureCover(tr);
    const rows = [
      ['details.title', tr.title], ['details.artist', creditsText(tr)], ['details.album', tr.album || '—'],
      ['details.year', tr.year || '—'], ['details.genre', tr.genre || '—'],
      ['details.duration', fmtTime(tr.duration)], ['details.format', (tr.ext || '').toUpperCase()],
      ['details.size', fmtBytes(tr.size)], ['details.path', tr.path]
    ];
    openModal({
      title: t('menu.details'),
      body: `<div class="details">${coverHtml(tr, url, 'details-cover')}<dl class="details-grid">${rows.map(([k, v]) => `<dt>${esc(t(k))}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div>`,
      actions: [
        { label: t('menu.editTags'), kind: 'ghost', onClick: close => { close(); router.navigate('/editor/' + tr.id); } },
        { label: t('common.play'), kind: 'primary', onClick: close => { close(); player.setQueue([tr.id], tr.id); } },
        { label: t('common.close'), kind: 'ghost' }
      ]
    });
  }

  const un1 = store.subscribe(['library', 'ui'], refreshDebounced,
    s => [s.library.tracks, s.library.scan.status, s.library.scan.done, s.ui.search, s.ui.sort, s.ui.sortDir]);
  const un2 = store.subscribe(['player'], updatePlayingRows, s => [s.player.currentId, s.player.playing]);
  refresh();

  return () => { alive = false; un1(); un2(); vlist.destroy(); sb.destroy(); coverQueue.length = 0; };
}