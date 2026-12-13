/* ============================================================
ONYX · Настройка треков: дашборд полноты, фильтры, сортировка.
ОПТИМИЗАЦИЯ: подсчёт проблем и перерисовка — с debounce 200 мс
и только при реальном изменении треков/фильтров (раньше на каждый
батч скана шло 1500×5 проверок + сортировка + innerHTML).
Дашборд красится только при изменившихся числах.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import db from '../utils/db.js';
import tagService from '../services/tagService.js';
import perf from '../utils/perf.js';
import VirtualList from '../components/virtualList.js';
import { openSortSheet } from '../components/sortSheet.js';
import { FIELDS, FIELD_ICON, issuesOf } from '../utils/trackHealth.js';
import { icon } from '../utils/icons.js';
import { $, esc, debounce, collator, baseName } from '../utils/helpers.js';
import { t } from '../utils/strings.js';
import { toast } from '../components/modal.js';

const MAX_BADGES = 3;

export function mount(outlet) {
  const ui = () => store.get().ui;
  const coverUrls = new Map();
  let alive = true;

  const view = document.createElement('section');
  view.className = 'view';
  view.innerHTML = `
<header class="view-head">
<button class="icon-btn" data-back>${icon('back')}</button>
<div class="grow"><h1 class="view-title">${esc(t('health.title'))}</h1><div class="view-sub">${esc(t('health.subtitle'))}</div></div>
</header>
<div class="view-scroll health-scroll">
<div class="card health-dash">
<div class="health-ring" data-ring><span data-ring-num></span></div>
<div class="health-stats">
<div class="health-stat"><b data-total></b><span>${esc(t('health.total'))}</span></div>
<div class="health-stat ok"><b data-ok></b><span>${esc(t('health.complete'))}</span></div>
<div class="health-stat warn"><b data-bad></b><span>${esc(t('health.withIssues'))}</span></div>
</div>
<div class="health-bar"><i data-bar></i></div>
<div class="health-actions"><button class="btn btn-s" data-fixtitles>${icon('tag')}<span>${esc(t('health.fixTitles'))}</span></button></div>
</div>
<div class="chips health-filters" data-filters></div>
<div class="lib-top">
<div class="searchbar">${icon('search')}<input class="input" data-search type="search" placeholder="${esc(t('library.search'))}" value="${esc(ui().healthSearch)}"></div>
<button class="icon-btn" data-sort title="${esc(t('sort.title'))}">${icon('settings')}</button>
</div>
<div class="vlist health-list" data-list></div>
<div class="empty hidden" data-empty></div>
</div>`;
  outlet.appendChild(view);
  const listEl = $('[data-list]', view), emptyEl = $('[data-empty]', view);
  let visible = [];

  function counts() {
    const tracks = store.get().library.tracks;
    const per = {}; FIELDS.forEach(f => per[f] = 0);
    let ok = 0;
    for (const tr of tracks) {
      const iss = issuesOf(tr);
      if (!iss.length) ok++;
      for (let i = 0; i < iss.length; i++) per[iss[i]]++;
    }
    return { total: tracks.length, ok, bad: tracks.length - ok, per };
  }

  let lastDashSig = '', lastFilterSig = '';
  function renderDash() {
    const c = counts();
    const pct = c.total ? Math.round(c.ok / c.total * 100) : 0;
    const dashSig = `${c.total}|${c.ok}|${c.bad}`;
    if (dashSig !== lastDashSig) {
      lastDashSig = dashSig;
      $('[data-ring-num]', view).textContent = pct + '%';
      $('[data-ring]', view).style.setProperty('--pct', pct);
      $('[data-total]', view).textContent = c.total;
      $('[data-ok]', view).textContent = c.ok;
      $('[data-bad]', view).textContent = c.bad;
      $('[data-bar]', view).style.width = pct + '%';
    }
    const f = ui().healthFilter;
    const filterSig = dashSig + '|' + f + '|' + FIELDS.map(fl => c.per[fl]).join(',');
    if (filterSig === lastFilterSig) return;
    lastFilterSig = filterSig;
    const chips = [
      { k: 'issues', label: t('health.filter.issues'), n: c.bad, ic: 'alert' },
      { k: 'all', label: t('health.filter.all'), n: c.total, ic: 'music' },
      { k: 'complete', label: t('health.filter.complete'), n: c.ok, ic: 'check' },
      ...FIELDS.map(fl => ({ k: fl, label: t('health.issue.' + fl), n: c.per[fl], ic: FIELD_ICON[fl] }))
    ];
    $('[data-filters]', view).innerHTML = chips.map(ch =>
      `<button class="chip${f === ch.k ? ' is-active' : ''}" data-filter="${ch.k}">${icon(ch.ic)}<span>${esc(ch.label)}</span><span class="chip-n">${ch.n}</span></button>`).join('');
  }

  function compute() {
    const { healthFilter, healthSearch, healthSort, healthSortDir } = ui();
    let tracks = store.get().library.tracks.map(tr => ({ tr, iss: issuesOf(tr) }));
    if (healthFilter === 'issues') tracks = tracks.filter(x => x.iss.length);
    else if (healthFilter === 'complete') tracks = tracks.filter(x => !x.iss.length);
    else if (FIELDS.includes(healthFilter)) tracks = tracks.filter(x => x.iss.includes(healthFilter));
    const q = healthSearch.trim().toLowerCase();
    if (q) tracks = tracks.filter(x => (x.tr.title + ' ' + x.tr.artist + ' ' + x.tr.name).toLowerCase().includes(q));
    const cmp = {
      issues: (a, b) => a.iss.length - b.iss.length || collator.compare(a.tr.title, b.tr.title),
      title: (a, b) => collator.compare(a.tr.title || a.tr.name, b.tr.title || b.tr.name),
      artist: (a, b) => collator.compare(a.tr.artist || '', b.tr.artist || '') || collator.compare(a.tr.title, b.tr.title)
    }[healthSort] || ((a, b) => a.iss.length - b.iss.length);
    const mul = healthSortDir === 'desc' ? -1 : 1;
    tracks.sort((a, b) => mul * cmp(a, b));
    visible = tracks;
  }

  const vlist = new VirtualList(listEl, x => {
    const tr = x.tr;
    const shown = x.iss.slice(0, MAX_BADGES);
    const rest = x.iss.length - shown.length;
    const badges = x.iss.length
      ? shown.map(f => `<span class="hbadge ${f}">${icon(FIELD_ICON[f])}<span>${esc(t('health.issue.' + f))}</span></span>`).join('') + (rest > 0 ? `<span class="hbadge more">+${rest}</span>` : '')
      : `<span class="hbadge ok">${icon('check')}<span>${esc(t('health.allGood'))}</span>`;
    const url = coverUrls.get(tr.id);
    return `
<div class="track-row health-row" data-hid="${esc(tr.id)}">
<div class="track-cover${tr.coverKey ? '' : ' is-missing'}" data-hcover>${url ? `<img src="${url}" alt="" loading="lazy">` : (tr.coverKey ? icon('music') : icon('alert'))}</div>
<div class="track-meta">
<div class="track-title${tr.title ? '' : ' is-missing'}">${esc(tr.title || tr.name)}</div>
<div class="track-artist">${esc(tr.artist || t('library.unknownArtist'))}</div>
<div class="hbadges">${badges}</div>
</div>
<button class="btn btn-s health-fix" data-fix="${esc(tr.id)}" title="${esc(t('health.fix'))}">${icon('edit')}<span>${esc(t('health.fix'))}</span></button>
</div>`;
  }, { rowVar: '--health-row-h', keyOf: x => x.tr.id });

  let coverActive = 0;
  const coverQueue = [];
  function pumpCovers() {
    const max = perf.caps().coversConcurrency;
    while (coverActive < max && coverQueue.length) {
      const tr = coverQueue.shift();
      coverActive++;
      tagService.ensureCover(tr).then(url => {
        coverActive--;
        if (!alive) return;
        coverUrls.set(tr.id, url || null);
        if (url) {
          const el = listEl.querySelector(`[data-hid="${CSS.escape(tr.id)}"] [data-hcover]`);
          if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
        }
        pumpCovers();
      }).catch(() => { coverActive--; coverUrls.set(tr.id, null); pumpCovers(); });
    }
  }
  vlist.onPaint = items => {
    for (const x of items) {
      const tr = x.tr;
      if (coverUrls.has(tr.id)) continue;
      coverUrls.set(tr.id, null);
      coverQueue.push(tr);
    }
    pumpCovers();
  };

  let lastEmpty = null;
  function refresh() {
    if (!alive) return;
    renderDash(); compute();
    vlist.setItems(visible);
    const showEmpty = visible.length === 0;
    listEl.classList.toggle('hidden', showEmpty);
    emptyEl.classList.toggle('hidden', !showEmpty);
    if (showEmpty && lastEmpty !== true) {
      emptyEl.innerHTML = `<div class="empty-art">${icon('check')}</div><div class="empty-title">${esc(t('health.nothingTitle'))}</div><div class="empty-text">${esc(t('health.nothingText'))}</div>`;
    }
    lastEmpty = showEmpty;
  }
  const refreshDebounced = debounce(refresh, 200);

  $('[data-filters]', view).addEventListener('click', e => { const b = e.target.closest('[data-filter]'); if (b) store.setUi({ healthFilter: b.dataset.filter }); });
  $('[data-search]', view).addEventListener('input', debounce(e => store.setUi({ healthSearch: e.target.value }), 200));
  $('[data-sort]', view).addEventListener('click', () => {
    const TEXT_DIR = { asc: t('sort.text.asc'), desc: t('sort.text.desc') };
    openSortSheet({
      title: t('sort.title'),
      options: [
        { key: 'issues', label: t('health.sort.issues'), icon: 'alert', defaultDir: 'desc', dirLabels: { asc: t('sort.issues.asc'), desc: t('sort.issues.desc') } },
        { key: 'title', label: t('health.sort.title'), icon: 'tag', defaultDir: 'asc', dirLabels: TEXT_DIR },
        { key: 'artist', label: t('health.sort.artist'), icon: 'user', defaultDir: 'asc', dirLabels: TEXT_DIR }
      ],
      value: ui().healthSort, dir: ui().healthSortDir,
      onChange: ({ key, dir }) => store.setUi({ healthSort: key, healthSortDir: dir })
    });
  });
  $('[data-back]', view).addEventListener('click', () => router.navigate('/settings'));

  listEl.addEventListener('click', e => {
    const fix = e.target.closest('[data-fix]');
    if (fix) { router.navigate('/editor/' + fix.dataset.fix); return; }
    const row = e.target.closest('[data-hid]');
    if (row) router.navigate('/editor/' + row.dataset.hid);
  });

  $('[data-fixtitles]', view).addEventListener('click', async () => {
    const patches = store.get().library.tracks.filter(tr => !tr.title || !tr.title.trim()).map(tr => ({ id: tr.id, title: baseName(tr.name) }));
    if (!patches.length) { toast(t('health.titlesOk'), 'info'); return; }
    store.upsertTracks(patches);
    await db.tracks.putMany(patches.map(p => store.findTrack(p.id)).filter(Boolean));
    toast(t('health.titlesFixed', { n: patches.length }), 'success');
    refresh();
  });

  const un = store.subscribe(['library', 'ui'], refreshDebounced,
    s => [s.library.tracks, s.ui.healthFilter, s.ui.healthSearch, s.ui.healthSort, s.ui.healthSortDir]);
  refresh();
  return () => { alive = false; un(); vlist.destroy(); coverQueue.length = 0; };
}