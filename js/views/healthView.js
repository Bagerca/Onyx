// js/views/healthView.js
/* ============================================================
ONYX · Настройка треков: дашборд полноты, фильтры, сортировка.
УНИФИКАЦИЯ:
· разметка строки → trackCard.healthRow (бейджи — доменная логика
этого экрана, передаются как готовая разметка);
· клик/клавиатура → components/trackList.js;
· пустое состояние → components/emptyState.js;
· сортировка → utils/sorters.js, поиск → utils/search.js;
· ленивые обложки → components/coverLoader.js (ключ=coverKey).
Дашборд и фильтры красятся только при изменившихся числах.
НОВОЕ: массовая нормализация имён файлов («Исполнитель —
Название.ext», канон редактора) — кнопка рядом с «Заполнить
названия», confirm с планом (переименовать/пропуски/уже канон),
локальный прогресс-баннер (.scan-banner + progressBar width) с
отменой между файлами. Store.library.scan НЕ трогаем — scanline
не должен врать «Сканирование». Логика плана/исполнения —
services/renameService; уход с экрана отменяет цикл (cleanup).
============================================================ */
import store from '../store.js';
import router from '../router.js';
import db from '../utils/db.js';
import VirtualList from '../components/virtualList.js';
import { healthRow } from '../components/trackCard.js';
import { createTrackList } from '../components/trackList.js';
import { createCoverLoader } from '../components/coverLoader.js';
import { renderEmpty } from '../components/emptyState.js';
import { openSortSheet } from '../components/sortSheet.js';
import { createProgressBar } from '../components/progressBar.js';
import renameService from '../services/renameService.js';
import { FIELDS, FIELD_ICON, issuesOf } from '../utils/trackHealth.js';
import { HEALTH_CMP, makeSort, healthSortOptions } from '../utils/sorters.js';
import { matchesQuery } from '../utils/search.js';
import { icon } from '../utils/icons.js';
import { $, esc, debounce, baseName } from '../utils/helpers.js';
import { t } from '../utils/strings.js';
import { toast, confirmDialog } from '../components/modal.js';

const MAX_BADGES = 3;

/** Бейджи проблем — доменная разметка экрана здоровья. */
function badgesHtml(iss) {
  if (!iss.length) return `<span class="hbadge ok">${icon('check')}<span>${esc(t('health.allGood'))}</span>`;
  const shown = iss.slice(0, MAX_BADGES);
  const rest = iss.length - shown.length;
  return shown.map(f => `<span class="hbadge ${f}">${icon(FIELD_ICON[f])}<span>${esc(t('health.issue.' + f))}</span></span>`).join('')
    + (rest > 0 ? `<span class="hbadge more">+${rest}</span>` : '');
}

export function mount(outlet) {
  const ui = () => store.get().ui;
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
<div class="health-actions">
<button class="btn btn-s" data-fixtitles>${icon('tag')}<span>${esc(t('health.fixTitles'))}</span></button>
<button class="btn btn-s" data-normalize>${icon('edit')}<span>${esc(t('health.normalizeNames'))}</span></button>
</div>
</div>
<div class="scan-banner hidden" data-rename-banner>
<div class="scan-banner-top"><span class="loader-squares"><i></i><i></i><i></i></span><span data-rename-label>${esc(t('health.normalizeProgress'))}</span><span class="num" data-rename-num>0/0</span></div>
<div class="scan-bar"><i data-rename-bar></i></div>
<div class="set-actions"><button class="btn btn-s btn-ghost" data-rename-cancel>${esc(t('common.cancel'))}</button></div>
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
  const dashBar = createDashBar($('[data-bar]', view));
  let visible = [];

  /* ---------- массовая нормализация имён (локальный прогресс) ---------- */
  const fixTitlesBtn = $('[data-fixtitles]', view);
  const normalizeBtn = $('[data-normalize]', view);
  const renameBanner = $('[data-rename-banner]', view);
  const renameNum = $('[data-rename-num]', view);
  const renameCancelBtn = $('[data-rename-cancel]', view);
  const renameBar = createProgressBar($('[data-rename-bar]', view), { mode: 'width' });
  let renameBusy = false, renameCancelled = false;

  /* Полоса дашборда — тот же width-контракт, что у scan-bar. */
  function createDashBar(el) {
    let last = -1;
    return {
      set(pct) {
        const v = Math.round(Math.max(0, Math.min(100, pct)));
        if (v === last || !el) return;
        last = v;
        el.style.width = v + '%';
      },
    };
  }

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
      dashBar.set(pct);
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
    if (healthSearch.trim()) tracks = tracks.filter(x => matchesQuery(healthSearch, x.tr.title, x.tr.artist, x.tr.name));
    tracks.sort(makeSort(HEALTH_CMP, healthSort, healthSortDir, 'issues'));
    visible = tracks;
  }

  /* ---------- ленивые обложки (единый конвейер) ---------- */
  const covers = createCoverLoader({
    onPaint: (tr, url) => {
      const el = listEl.querySelector(`[data-hid="${CSS.escape(tr.id)}"] [data-hcover]`);
      if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
    }
  });
  const vlist = new VirtualList(listEl, x => healthRow(x.tr, {
    url: covers.urlFor(x.tr),
    badges: badgesHtml(x.iss),
  }), { rowVar: '--health-row-h', keyOf: x => x.tr.id });
  vlist.onPaint = items => covers.load(items.map(x => x.tr));

  /* ---------- поведение списка (единый контроллер) ---------- */
  const list = createTrackList(listEl, {
    rowSel: '.health-row',
    idAttr: 'data-hid',
    moreSel: '[data-fix]',
    coverSel: '[data-hcover]',
    onActivate: id => { if (id) router.navigate('/editor/' + id); },
    onMore: btn => router.navigate('/editor/' + btn.dataset.fix),
  });

  let lastEmpty = null;
  function refresh() {
    if (!alive) return;
    renderDash(); compute();
    vlist.setItems(visible);
    const showEmpty = visible.length === 0;
    listEl.classList.toggle('hidden', showEmpty);
    emptyEl.classList.toggle('hidden', !showEmpty);
    if (showEmpty && lastEmpty !== true) {
      renderEmpty(emptyEl, {
        icon: 'check',
        title: t('health.nothingTitle'),
        text: t('health.nothingText'),
      });
    }
    lastEmpty = showEmpty;
  }
  const refreshDebounced = debounce(refresh, 200);

  $('[data-filters]', view).addEventListener('click', e => { const b = e.target.closest('[data-filter]'); if (b) store.setUi({ healthFilter: b.dataset.filter }); });
  $('[data-search]', view).addEventListener('input', debounce(e => store.setUi({ healthSearch: e.target.value }), 200));
  $('[data-sort]', view).addEventListener('click', () => {
    openSortSheet({
      title: t('sort.title'),
      options: healthSortOptions(),
      value: ui().healthSort, dir: ui().healthSortDir,
      onChange: ({ key, dir }) => store.setUi({ healthSort: key, healthSortDir: dir })
    });
  });
  $('[data-back]', view).addEventListener('click', () => router.navigate('/settings'));

  fixTitlesBtn.addEventListener('click', async () => {
    if (renameBusy) return;
    const patches = store.get().library.tracks.filter(tr => !tr.title || !tr.title.trim()).map(tr => ({ id: tr.id, title: baseName(tr.name) }));
    if (!patches.length) { toast(t('health.titlesOk'), 'info'); return; }
    store.upsertTracks(patches);
    await db.tracks.putMany(patches.map(p => store.findTrack(p.id)).filter(Boolean));
    toast(t('health.titlesFixed', { n: patches.length }), 'success');
    refresh();
  });

  /* ---------- нормализация имён: план → confirm → цикл → отчёт ---------- */
  async function doNormalize() {
    if (renameBusy || !alive) return;
    let plan;
    try { plan = renameService.buildPlan(); }
    catch (e) {
      console.error('[Health] план переименования не собран', e);
      toast(t('health.normalizeFail'), 'error');
      return;
    }
    if (!plan.items.length) { toast(t('health.normalizeNone'), 'info'); return; }

    const ok = await confirmDialog({
      title: t('health.normalizeTitle'),
      text: t('health.normalizeConfirm', { n: plan.items.length, k: plan.conflicts.length, s: plan.same }),
      confirmLabel: t('health.normalizeRun'),
    });
    if (!ok || !alive) return;

    renameBusy = true; renameCancelled = false;
    normalizeBtn.disabled = true; fixTitlesBtn.disabled = true;
    renameCancelBtn.disabled = false;
    renameBanner.classList.remove('hidden');
    renameNum.textContent = '0/' + plan.items.length;
    renameBar.reset();
    console.log('[Health] массовая нормализация имён:', plan.items.length, 'файлов');

    let result = null;
    try {
      result = await renameService.run(plan, {
        onProgress: p => {
          if (!alive) return;
          renameNum.textContent = p.done + '/' + p.total;
          renameBar.set(p.total ? p.done / p.total : 0);
        },
        isCancelled: () => renameCancelled || !alive,
      });
    } catch (e) {
      console.error('[Health] нормализация упала', e);
      toast(t('health.normalizeFail'), 'error');
    }

    renameBusy = false;
    if (!alive) return;   // экран ушёл — DOM не трогаем, плеер синхронизирован внутри run
    renameBanner.classList.add('hidden');
    renameBar.reset();
    normalizeBtn.disabled = false; fixTitlesBtn.disabled = false;

    if (result) {
      if (result.cancelled) {
        toast(t('health.normalizeCancelled', { n: result.renamed }), 'info');
      } else if (result.aborted) {
        const why = result.aborted === 'needRescan' ? t('player.needRescan') : t('health.normalizeFail');
        const head = result.renamed ? t('health.normalizeDone', { n: result.renamed }) + ' · ' : '';
        toast(head + why, result.aborted === 'needRescan' ? 'warning' : 'error');
      } else {
        let msg = t('health.normalizeDone', { n: result.renamed });
        const skipped = result.skipped + plan.conflicts.length;
        if (skipped) msg += ' · ' + t('health.normalizeSkipped', { n: skipped });
        if (result.failed) msg += ' · ' + t('health.normalizeFailed', { n: result.failed });
        toast(msg, result.renamed ? 'success' : (result.failed ? 'error' : 'info'));
      }
    }
    refresh();
  }

  normalizeBtn.addEventListener('click', doNormalize);
  renameCancelBtn.addEventListener('click', () => {
    if (!renameBusy) return;
    renameCancelled = true;
    renameCancelBtn.disabled = true;
    console.log('[Health] отмена нормализации по запросу');
  });

  const un = store.subscribe(['library', 'ui'], refreshDebounced,
    s => [s.library.tracks, s.ui.healthFilter, s.ui.healthSearch, s.ui.healthSort, s.ui.healthSortDir]);
  refresh();

  return () => {
    alive = false;
    renameCancelled = true;   // цикл остановится между файлами (каждый rename атомарен)
    un();
    list.destroy();
    vlist.destroy();
    covers.destroy();
    renameBar.destroy();
  };
}