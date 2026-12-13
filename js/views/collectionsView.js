/* ============================================================
ONYX · Коллекции — альбомы.
ОПТИМИЗАЦИЯ:
· paint/render с debounce 150 мс — во время скана список больше
  не пересобирается на каждый батч тегов.
· Обложки грузятся параллельно с ограниченной конкуренцией и
  отменяются токеном при устаревании рендера.
· Фон детали — pre-baked миниатюра вместо полноэкранного blur.
· Подписки с селекторами; playing-строки красятся точечно.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import player from '../components/player.js';
import collectionService from '../services/collectionService.js';
import perf from '../utils/perf.js';
import VirtualList from '../components/virtualList.js';
import { coverHtml, eqHtml } from '../components/trackCard.js';
import { openModal, sheetMenu, confirmDialog, toast } from '../components/modal.js';
import { openSortSheet } from '../components/sortSheet.js';
import { openCollectionForm } from '../components/collectionPicker.js';
import { createSearchBar } from '../components/searchBar.js';
import { icon } from '../utils/icons.js';
import { $, esc, debounce, collator, fmtTime } from '../utils/helpers.js';
import { t, plural } from '../utils/strings.js';
import tagService from '../services/tagService.js';

function artistLabel(tracks) {
  const counts = new Map();
  for (const tr of tracks) {
    const n = (tr.artist || '').trim();
    if (n) counts.set(n, (counts.get(n) || 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(x => x[0]);
  if (!sorted.length) return t('library.unknownArtist');
  if (sorted.length <= 2) return sorted.join(', ');
  return t('collections.variousArtists');
}

function yearRange(tracks) {
  const ys = tracks.map(tr => parseInt(tr.year, 10)).filter(Number.isFinite);
  if (!ys.length) return '';
  const a = Math.min(...ys), b = Math.max(...ys);
  return a === b ? String(a) : `${a}–${b}`;
}

/* Ограниченный параллелизм для обложек */
function makeLoader(limit) {
  let active = 0;
  const queue = [];
  const pump = () => {
    while (active < limit && queue.length) {
      const job = queue.shift();
      active++;
      Promise.resolve()
        .then(job.fn)
        .then(job.done)
        .catch(() => job.done(null))
        .finally(() => { active--; pump(); });
    }
  };
  return {
    push(fn, done) { queue.push({ fn, done }); pump(); },
    clear() { queue.length = 0; }
  };
}

export function mount(outlet, ctx) {
  const id = ctx.params.id;
  return id ? mountDetail(outlet, id) : mountList(outlet);
}

/* ---------------- СПИСОК ---------------- */
function mountList(outlet) {
  const ui = () => store.get().ui;
  const ddCovers = new Map();
  let alive = true, paintToken = 0;

  const view = document.createElement('section');
  view.className = 'view';
  view.innerHTML = `
<div class="lib-top" data-libtop>
<button class="icon-btn" data-sort title="${esc(t('sort.title'))}">${icon('settings')}</button>
<button class="icon-btn" data-import title="${esc(t('collections.import'))}">${icon('download')}</button>
<button class="icon-btn" data-create title="${esc(t('collections.create'))}">${icon('plus')}</button>
</div>
<button class="chip filter-chip hidden" data-filterchip>${icon('search')}<span data-filterlabel></span>${icon('close')}</button>
<div class="view-scroll"><div class="col-grid" data-grid></div><div class="empty hidden" data-empty></div></div>`;
  outlet.appendChild(view);
  const grid = $('[data-grid]', view), emptyEl = $('[data-empty]', view);
  const loader = makeLoader(perf.caps().coversConcurrency);

  function findCols(q) {
    const needle = q.trim().toLowerCase();
    if (!needle) return { list: [], total: 0 };
    const scored = []; let total = 0;
    for (const c of collectionService.list()) {
      const name = (c.name || '').toLowerCase(), desc = (c.description || '').toLowerCase();
      let score = -1;
      if (name.startsWith(needle)) score = 0; else if (name.includes(needle)) score = 1; else if (desc.includes(needle)) score = 2;
      if (score >= 0) { total++; scored.push({ c, score }); }
    }
    scored.sort((a, b) => a.score - b.score || collator.compare(a.c.name, b.c.name));
    return { list: scored.slice(0, 5).map(x => x.c), total };
  }

  const sb = createSearchBar({
    placeholder: t('collections.search'),
    value: ui().colSearch,
    suggest: findCols,
    renderRow: (c, active) => {
      const { count, duration } = collectionService.totals(c);
      return `
<button class="search-item${active ? ' is-active' : ''}" data-sid="${esc(c.id)}">
<span class="search-cover" data-scover="${esc(c.id)}">${icon('disc')}</span>
<span class="search-meta"><span class="search-title">${esc(c.name)}</span><span class="search-artist">${esc(artistLabel(collectionService.tracksOf(c)))} · ${count} ${plural('tracks', count)}</span></span>
<span class="track-dur">${fmtTime(duration)}</span>
</button>`;
    },
    paintRow: async (c, listEl) => {
      let url = ddCovers.get(c.id);
      if (!url) { url = await collectionService.coverUrl(c); if (url) ddCovers.set(c.id, url); }
      const el = listEl.querySelector(`[data-scover="${CSS.escape(c.id)}"]`);
      if (url && el) el.innerHTML = `<img src="${url}" alt="">`;
    },
    onSearch: q => store.setUi({ colSearch: q }),
    onPick: c => router.navigate('/collections/' + c.id)
  });
  $('[data-libtop]', view).prepend(sb.el);
  $('[data-filterchip]', view).addEventListener('click', () => sb.clear());

  function sortOptions() {
    return [
      { key: 'created', label: t('collections.sort.created'), icon: 'sparkle', defaultDir: 'desc', dirLabels: { asc: t('sort.date.asc'), desc: t('sort.date.desc') } },
      { key: 'name', label: t('collections.sort.name'), icon: 'tag', defaultDir: 'asc', dirLabels: { asc: t('sort.text.asc'), desc: t('sort.text.desc') } },
      { key: 'tracks', label: t('collections.sort.tracks'), icon: 'music', defaultDir: 'desc', dirLabels: { asc: t('sort.count.asc'), desc: t('sort.count.desc') } }
    ];
  }

  function compute() {
    const { colSearch, colSort, colSortDir } = ui();
    let cols = collectionService.list();
    const q = colSearch.trim().toLowerCase();
    if (q) cols = cols.filter(c => (c.name + ' ' + (c.description || '')).toLowerCase().includes(q));
    const cmp = {
      name: (a, b) => collator.compare(a.name, b.name),
      tracks: (a, b) => a.trackIds.length - b.trackIds.length || collator.compare(a.name, b.name),
      created: (a, b) => (a.createdAt || 0) - (b.createdAt || 0) || collator.compare(a.name, b.name)
    }[colSort] || ((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const mul = colSortDir === 'desc' ? -1 : 1;
    return cols.slice().sort((a, b) => mul * cmp(a, b));
  }

  let lastEmptySig = '';
  function paint() {
    if (!alive) return;
    const token = ++paintToken;
    loader.clear();
    const cols = compute();
    const q = ui().colSearch;
    const chip = $('[data-filterchip]', view);
    chip.classList.toggle('hidden', !q);
    if (q) $('[data-filterlabel]', view).textContent = t('search.filter', { q });
    sb.setValue(q);

    grid.innerHTML = cols.map(c => {
      const { count, duration } = collectionService.totals(c);
      const cached = ddCovers.get(c.id);
      return `
<article class="col-card" data-cid="${esc(c.id)}" role="button" tabindex="0">
<div class="col-card-cover" data-ccover="${esc(c.id)}">${cached ? `<img src="${cached}" alt="" loading="lazy">` : icon('disc')}</div>
<div class="col-card-body">
<div class="col-card-name">${esc(c.name)}</div>
<div class="col-card-artist">${esc(artistLabel(collectionService.tracksOf(c)))}</div>
<div class="col-card-meta">${count} ${plural('tracks', count)} · ${fmtTime(duration)}</div>
</div>
<button class="icon-btn col-card-more" data-cmore="${esc(c.id)}" aria-label="menu">${icon('more')}</button>
</article>`;
    }).join('');

    const showEmpty = cols.length === 0;
    grid.classList.toggle('hidden', showEmpty);
    emptyEl.classList.toggle('hidden', !showEmpty);
    const sig = showEmpty ? (q || 'empty') : '';
    if (showEmpty && sig !== lastEmptySig) {
      lastEmptySig = sig;
      emptyEl.innerHTML = `<div class="empty-art">${icon('disc')}</div><div class="empty-title">${esc(t('collections.emptyTitle'))}</div><div class="empty-text">${esc(t('collections.emptyText'))}</div>
<div class="empty-actions"><button class="btn btn-primary" data-create2>${icon('plus')}<span>${esc(t('collections.create'))}</span></button>
<button class="btn" data-import2>${icon('download')}<span>${esc(t('collections.import'))}</span></button></div>`;
      $('[data-create2]', emptyEl).addEventListener('click', () => openCollectionForm({ onSaved: paint }));
      $('[data-import2]', emptyEl).addEventListener('click', openImport);
    } else if (!showEmpty) lastEmptySig = '';

    for (const c of cols) {
      if (ddCovers.has(c.id)) continue;
      loader.push(
        () => collectionService.coverUrl(c),
        url => {
          if (!alive || token !== paintToken) return;
          ddCovers.set(c.id, url || null);
          if (!url) return;
          const el = grid.querySelector(`[data-ccover="${CSS.escape(c.id)}"]`);
          if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
        }
      );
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
            const n = await collectionService.importByTag(body.querySelector('[data-field]').value, Number(body.querySelector('[data-min]').value) || 2);
            close();
            toast(n ? t('collections.imported', { n }) : t('collections.importNone'), n ? 'success' : 'info');
            paint();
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
        { icon: 'play', label: t('collections.play'), onClick: () => playCollection(c) },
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

  function playCollection(c) {
    const ids = c.trackIds.filter(x => store.findTrack(x));
    if (!ids.length) { toast(t('collections.emptyPlay'), 'warning'); return; }
    player.setQueue(ids, ids[0]);
    router.navigate('/track/' + ids[0]);
  }

  $('[data-create]', view).addEventListener('click', () => openCollectionForm({ onSaved: paint }));
  $('[data-import]', view).addEventListener('click', openImport);
  $('[data-sort]', view).addEventListener('click', () => {
    openSortSheet({
      title: t('sort.title'), options: sortOptions(), value: ui().colSort, dir: ui().colSortDir,
      onChange: ({ key, dir }) => store.setUi({ colSort: key, colSortDir: dir })
    });
  });

  grid.addEventListener('click', e => {
    const more = e.target.closest('[data-cmore]');
    if (more) { e.stopPropagation(); openMenu(more.dataset.cmore); return; }
    const card = e.target.closest('[data-cid]');
    if (card) router.navigate('/collections/' + card.dataset.cid);
  });
  grid.addEventListener('keydown', e => { if (e.key === 'Enter') { const card = e.target.closest('[data-cid]'); if (card) router.navigate('/collections/' + card.dataset.cid); } });

  const un = store.subscribe(['collections', 'library', 'ui'], paintDebounced,
    s => [s.collections, s.library.tracks, s.ui.colSearch, s.ui.colSort, s.ui.colSortDir]);
  paint();
  return () => { alive = false; un(); sb.destroy(); loader.clear(); };
}

/* ---------------- ДЕТАЛЬ: АЛЬБОМ ---------------- */
function mountDetail(outlet, id) {
  const col = () => collectionService.get(id);
  if (!col()) {
    const el = document.createElement('section');
    el.className = 'view';
    el.innerHTML = `<div class="empty"><div class="empty-art">${icon('alert')}</div><div class="empty-title">${esc(t('collections.notFound'))}</div><div class="empty-actions"><button class="btn btn-primary" data-back>${esc(t('collections.title'))}</button></div></div>`;
    outlet.appendChild(el);
    $('[data-back]', el).addEventListener('click', () => router.navigate('/collections'));
    return () => {};
  }

  const coverUrls = new Map();
  let alive = true, coverToken = 0, playState = '';
  const loader = makeLoader(perf.caps().coversConcurrency);

  const view = document.createElement('section');
  view.className = 'view col-detail';
  view.innerHTML = `
<div class="col-backdrop" aria-hidden="true"><img data-bd alt=""><i class="col-backdrop-dim"></i></div>
<header class="view-head col-head">
<button class="icon-btn" data-back>${icon('back')}</button>
<div class="grow"><div class="col-head-label">${esc(t('collections.detail'))}</div></div>
<button class="icon-btn" data-menu>${icon('more')}</button>
</header>
<div class="col-hero">
<div class="col-hero-cover" data-cover>${icon('disc')}</div>
<div class="col-hero-info">
<h1 class="col-hero-title" data-name></h1>
<div class="col-hero-artist" data-artist></div>
<div class="col-meta-chips" data-meta></div>
</div>
</div>
<div class="col-hero-actions">
<button class="btn btn-primary col-play" data-play>${icon('play')}<span>${esc(t('collections.play'))}</span></button>
<button class="btn" data-shuffle>${icon('shuffle')}<span>${esc(t('collections.shuffle'))}</span></button>
<button class="btn" data-add>${icon('plus')}<span>${esc(t('collections.addTracks'))}</span></button>
</div>
<div class="vlist col-list" data-list></div>
<div class="empty hidden" data-empty></div>`;
  outlet.appendChild(view);

  const listEl = $('[data-list]', view), emptyEl = $('[data-empty]', view);
  const refs = {
    bd: $('[data-bd]', view), cover: $('[data-cover]', view), name: $('[data-name]', view),
    artist: $('[data-artist]', view), meta: $('[data-meta]', view), play: $('[data-play]', view)
  };

  const vlist = new VirtualList(listEl, (tr, i) => {
    const p = store.get().player;
    const cur = p.currentId === tr.id;
    return `
<div class="track-row col-row${cur ? ' is-current' : ''}" draggable="true" data-idx="${i}" data-id="${esc(tr.id)}">
<span class="col-handle" title="${esc(t('collections.dragHint'))}">${icon('queue')}</span>
<span class="col-num" data-num data-mode="${cur ? 'eq' : 'num'}">${cur ? eqHtml(p.playing) : esc(String(i + 1))}</span>
${coverHtml(tr, coverUrls.get(tr.id) || null)}
<div class="track-meta"><div class="track-title">${esc(tr.title)}</div><div class="track-artist">${esc(tr.artist || t('library.unknownArtist'))}</div></div>
<span class="track-dur">${fmtTime(tr.duration)}</span>
<button class="icon-btn track-more" data-rmore="${i}" aria-label="menu">${icon('more')}</button>
</div>`;
  }, { keyOf: tr => tr.id });

  vlist.onPaint = items => {
    updatePlaying();
    for (const tr of items) {
      if (coverUrls.has(tr.id)) continue;
      coverUrls.set(tr.id, null);
      loader.push(
        () => tagService.ensureCover(tr),
        url => {
          if (!alive || !url) return;
          coverUrls.set(tr.id, url);
          const el = listEl.querySelector(`[data-id="${CSS.escape(tr.id)}"] [data-cover]`);
          if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
        }
      );
    }
  };

  function paintRow(row, p) {
    const cur = row.dataset.id === p.currentId;
    row.classList.toggle('is-current', cur);
    const num = row.querySelector('[data-num]');
    if (!num) return;
    const want = cur ? 'eq' : 'num';
    if (num.dataset.mode !== want) {
      num.dataset.mode = want;
      num.innerHTML = cur ? eqHtml(p.playing) : esc(String(Number(row.dataset.idx) + 1));
    } else if (cur) {
      const eq = num.querySelector('.eq');
      if (eq) eq.classList.toggle('is-paused', !p.playing);
    }
  }

  let lastCur = null, lastPlaying = null;
  function updatePlaying(force = false) {
    const p = store.get().player;
    if (!force && p.currentId === lastCur && p.playing === lastPlaying) return;
    lastCur = p.currentId; lastPlaying = p.playing;
    const c = col();
    const ids = c ? c.trackIds : [];
    const active = !!p.currentId && ids.includes(p.currentId);
    const st = active && p.playing ? 'pause' : 'play';
    if (st !== playState) {
      playState = st;
      refs.play.innerHTML = icon(st === 'pause' ? 'pause' : 'play') + `<span>${esc(st === 'pause' ? t('common.pause') : t('collections.play'))}</span>`;
      refs.play.classList.toggle('is-playing', st === 'pause');
    }
    listEl.querySelectorAll('.col-row').forEach(row => paintRow(row, p));
  }

  async function render() {
    if (!alive) return;
    const c = col(); if (!c) { router.navigate('/collections'); return; }
    const tracks = collectionService.tracksOf(c);
    const { count, duration } = collectionService.totals(c);
    refs.name.textContent = c.name;
    refs.artist.textContent = artistLabel(tracks);
    const yr = yearRange(tracks);
    refs.meta.innerHTML = [
      `${count} ${plural('tracks', count)}`,
      fmtTime(duration),
      ...(yr ? [yr] : [])
    ].map(x => `<span class="col-meta-chip">${esc(x)}</span>`).join('');

    const token = ++coverToken;
    try {
      const url = await collectionService.coverUrl(c);
      if (!alive || token !== coverToken) return;
      refs.cover.innerHTML = url ? `<img src="${url}" alt="">` : icon('disc');
      const bd = await collectionService.backdropUrl(c);
      if (!alive || token !== coverToken) return;
      if (bd && bd.url) {
        refs.bd.classList.toggle('is-raw', !bd.prebaked);
        refs.bd.onload = () => refs.bd.classList.add('is-visible');
        refs.bd.src = bd.url;
      } else {
        refs.bd.classList.remove('is-visible');
        refs.bd.removeAttribute('src');
      }
    } catch (e) { console.warn('[Collections] cover', e); }

    vlist.setItems(tracks);
    const showEmpty = tracks.length === 0;
    listEl.classList.toggle('hidden', showEmpty);
    emptyEl.classList.toggle('hidden', !showEmpty);
    if (showEmpty) {
      emptyEl.innerHTML = `<div class="empty-art">${icon('music')}</div><div class="empty-title">${esc(t('collections.emptyTracks'))}</div><div class="empty-text">${esc(t('collections.emptyTracksText'))}</div>
<div class="empty-actions"><button class="btn btn-primary" data-add2>${icon('plus')}<span>${esc(t('collections.addTracks'))}</span></button></div>`;
      $('[data-add2]', emptyEl).addEventListener('click', openPicker);
    }
    updatePlaying(true);
  }
  const renderDebounced = debounce(render, 150);

  function playAll(shuffle) {
    const c = col();
    let ids = c.trackIds.filter(x => store.findTrack(x));
    if (!ids.length) { toast(t('collections.emptyPlay'), 'warning'); return; }
    if (shuffle) { ids = ids.slice(); for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; } }
    player.setQueue(ids, ids[0]);
    router.navigate('/track/' + ids[0]);
  }

  function openPicker() {
    const c = col();
    const selected = new Set();
    const body = document.createElement('div');
    body.className = 'picker';
    body.innerHTML = `
<div class="searchbar">${icon('search')}<input class="input" data-psearch type="search" placeholder="${esc(t('library.search'))}"></div>
<div class="picker-bar"><span class="muted" data-pcount></span><button class="btn btn-s btn-ghost" data-pall>${esc(t('collections.selectAll'))}</button></div>
<div class="vlist picker-list" data-plist></div>`;
    let filtered = [];
    const pv = new VirtualList(body.querySelector('[data-plist]'), tr => `
<div class="track-row picker-row${selected.has(tr.id) ? ' is-selected' : ''}" data-pid="${esc(tr.id)}">
<span class="picker-check">${selected.has(tr.id) ? icon('check') : ''}</span>
${coverHtml(tr, null)}
<div class="track-meta"><div class="track-title">${esc(tr.title)}</div><div class="track-artist">${esc(tr.artist || t('library.unknownArtist'))}</div></div>
<span class="track-dur">${fmtTime(tr.duration)}</span>
</div>`, { rowH: 64, keyOf: tr => tr.id });

    function computeP() {
      const q = body.querySelector('[data-psearch]').value.trim().toLowerCase();
      const inCol = new Set(c.trackIds);
      filtered = store.get().library.tracks.filter(tr => !inCol.has(tr.id) && (!q || (tr.title + ' ' + tr.artist + ' ' + tr.album).toLowerCase().includes(q)));
      filtered.sort((a, b) => collator.compare(a.title, b.title));
      pv.setItems(filtered);
      body.querySelector('[data-pcount]').textContent = t('collections.selected', { n: selected.size });
    }
    body.querySelector('[data-psearch]').addEventListener('input', debounce(computeP, 180));
    body.querySelector('[data-pall]').addEventListener('click', () => {
      filtered.forEach(tr => selected.add(tr.id)); pv.update();
      body.querySelector('[data-pcount]').textContent = t('collections.selected', { n: selected.size });
    });
    body.querySelector('[data-plist]').addEventListener('click', e => {
      const row = e.target.closest('[data-pid]'); if (!row) return;
      const tid = row.dataset.pid;
      if (selected.has(tid)) selected.delete(tid); else selected.add(tid);
      pv.update();
      body.querySelector('[data-pcount]').textContent = t('collections.selected', { n: selected.size });
    });

    openModal({
      title: t('collections.addTracks'), body, wide: true,
      actions: [
        { label: t('common.cancel'), kind: 'ghost', onClick: close => { pv.destroy(); close(); } },
        {
          label: t('collections.addSelected'), kind: 'primary', onClick: async close => {
            if (!selected.size) { toast(t('collections.nothingSelected'), 'warning'); return; }
            await collectionService.addTracks(c.id, [...selected]);
            pv.destroy(); close(); render();
            toast(t('collections.added', { n: selected.size, name: c.name }), 'success');
          }
        }
      ],
      onClose: () => pv.destroy()
    });
    computeP();
  }

  /* --- Drag-reorder --- */
  let dragFrom = null;
  listEl.addEventListener('dragstart', e => { const row = e.target.closest('[data-idx]'); if (!row) return; dragFrom = Number(row.dataset.idx); row.classList.add('is-dragging'); e.dataTransfer.effectAllowed = 'move'; });
  listEl.addEventListener('dragend', e => { const row = e.target.closest('[data-idx]'); if (row) row.classList.remove('is-dragging'); listEl.querySelectorAll('.is-dragover').forEach(r => r.classList.remove('is-dragover')); });
  listEl.addEventListener('dragover', e => { const row = e.target.closest('[data-idx]'); if (!row || dragFrom == null) return; e.preventDefault(); listEl.querySelectorAll('.is-dragover').forEach(r => r.classList.remove('is-dragover')); row.classList.add('is-dragover'); });
  listEl.addEventListener('drop', async e => {
    const row = e.target.closest('[data-idx]'); if (!row || dragFrom == null) return;
    e.preventDefault();
    await collectionService.reorder(id, dragFrom, Number(row.dataset.idx));
    dragFrom = null; render();
  });

  listEl.addEventListener('click', e => {
    const more = e.target.closest('[data-rmore]');
    if (more) {
      e.stopPropagation();
      const i = Number(more.dataset.rmore);
      const c = col(); const tr = store.findTrack(c.trackIds[i]); if (!tr) return;
      sheetMenu({
        title: tr.title,
        items: [
          { icon: 'play', label: t('common.play'), onClick: () => { player.setQueue(c.trackIds, tr.id); router.navigate('/track/' + tr.id); } },
          { icon: 'arrowUp', label: t('collections.moveUp'), onClick: async () => { await collectionService.move(id, i, -1); render(); } },
          { icon: 'arrowDown', label: t('collections.moveDown'), onClick: async () => { await collectionService.move(id, i, 1); render(); } },
          {
            icon: 'trash', label: t('collections.removeTrack'), danger: true, onClick: async () => {
              await collectionService.removeTracks(id, [tr.id]); render();
              toast(t('collections.trackRemoved'), 'info', 6000, { label: t('toast.undo'), onClick: async () => { await collectionService.addTracks(id, [tr.id]); render(); } });
            }
          }
        ]
      });
      return;
    }
    const row = e.target.closest('.col-row'); if (!row) return;
    const c = col();
    player.setQueue(c.trackIds, row.dataset.id);
  });

  $('[data-back]', view).addEventListener('click', () => router.navigate('/collections'));
  refs.play.addEventListener('click', () => {
    const p = store.get().player;
    const c = col();
    if (p.currentId && c.trackIds.includes(p.currentId)) player.playPause();
    else playAll(false);
  });
  $('[data-shuffle]', view).addEventListener('click', () => playAll(true));
  $('[data-add]', view).addEventListener('click', openPicker);
  $('[data-menu]', view).addEventListener('click', () => {
    const c = col();
    sheetMenu({
      title: c.name,
      items: [
        { icon: 'edit', label: t('collections.edit'), onClick: () => openCollectionForm({ collection: c, onSaved: render }) },
        {
          icon: 'trash', label: t('collections.delete'), danger: true, onClick: async () => {
            const ok = await confirmDialog({ title: t('collections.delete'), text: t('collections.deleteConfirm', { name: c.name }), confirmLabel: t('common.delete'), danger: true });
            if (!ok) return;
            const removed = await collectionService.remove(id);
            router.navigate('/collections');
            toast(t('collections.deleted'), 'info', 6000, { label: t('toast.undo'), onClick: () => collectionService.restore(removed) });
          }
        }
      ]
    });
  });

  const un1 = store.subscribe(['collections', 'library'], renderDebounced,
    s => [s.collections, s.library.tracks]);
  const un2 = store.subscribe(['player'], () => updatePlaying(),
    s => [s.player.currentId, s.player.playing]);
  render();
  return () => { alive = false; un1(); un2(); vlist.destroy(); loader.clear(); };
}