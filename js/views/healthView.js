// js/views/healthView.js
/* ============================================================
ONYX · Настройка треков — ОРКЕСТРАТОР.
ИЗМЕНЕНО (декомпозиция): файл держал разметку, дашборд, фильтры,
список и два массовых сценария в одном замыкании. Теперь:
health/dom.js            разметка + refs (классы 1:1)
health/dashboard.js      counts, кольцо, числа, полоса, чипы-фильтры
health/normalizeFlow.js  «Заполнить названия» + нормализация имён
(план → confirm → цикл → отчёт, баннер/отмена)
Здесь остались: фильтр/поиск/сортировка, виртуальный список,
ленивые обложки, бейджи проблем, пустое состояние, подписки
и cleanup.
ПОВЕДЕНИЕ НЕ МЕНЯЛОСЬ:
· дашборд и фильтры красятся только при изменившихся числах;
· строка — trackCard.healthRow, поведение — trackList;
· пустой список — «Здесь чисто» один раз на переход в пустоту;
· Store.library.scan НЕ трогаем: прогресс массовых операций
локальный, scanline не врёт «Сканирование»;
· уход с экрана отменяет цикл переименования между файлами.
ИЗМЕНЕНО (партия U1b-2): селектор обложки строки экранируется
ОБЩИМ cssEscape из helpers (fallback для старых WebView).
============================================================ */
import store from '../store.js';
import router from '../router.js';
import VirtualList from '../components/virtualList.js';
import { healthRow } from '../components/trackCard.js';
import { createTrackList } from '../components/trackList.js';
import { createCoverLoader } from '../components/coverLoader.js';
import { renderEmpty } from '../components/emptyState.js';
import { openSortSheet } from '../components/sortSheet.js';
import { FIELDS, FIELD_ICON, issuesOf } from '../utils/trackHealth.js';
import { HEALTH_CMP, makeSort, healthSortOptions } from '../utils/sorters.js';
import { matchesQuery } from '../utils/search.js';
import { icon } from '../utils/icons.js';
import { esc, debounce, cssEscape } from '../utils/helpers.js';
import { t } from '../utils/strings.js';
import { buildHealthDom } from './health/dom.js';
import { createDashboard } from './health/dashboard.js';
import { createNormalizeFlow } from './health/normalizeFlow.js';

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
  let visible = [];
  const { el: view, refs } = buildHealthDom({ search: ui().healthSearch });
  outlet.appendChild(view);
  const dash = createDashboard({ refs, getFilter: () => ui().healthFilter });
  const flow = createNormalizeFlow({ refs, isAlive: () => alive, onDone: () => refresh() });
  /* ---------- фильтр + поиск + сортировка ---------- */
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
      const el = refs.list.querySelector(`[data-hid="${cssEscape(tr.id)}"] [data-hcover]`);
      if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
    },
  });
  const vlist = new VirtualList(refs.list, x => healthRow(x.tr, {
    url: covers.urlFor(x.tr),
    badges: badgesHtml(x.iss),
  }), { rowVar: '--health-row-h', keyOf: x => x.tr.id });
  vlist.onPaint = items => covers.load(items.map(x => x.tr));
  /* ---------- поведение списка (единый контроллер) ---------- */
  const list = createTrackList(refs.list, {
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
    dash.render();
    compute();
    vlist.setItems(visible);
    const showEmpty = visible.length === 0;
    refs.list.classList.toggle('hidden', showEmpty);
    refs.empty.classList.toggle('hidden', !showEmpty);
    if (showEmpty && lastEmpty !== true) {
      renderEmpty(refs.empty, {
        icon: 'check',
        title: t('health.nothingTitle'),
        text: t('health.nothingText'),
      });
    }
    lastEmpty = showEmpty;
  }
  const refreshDebounced = debounce(refresh, 200);
  /* ---------- шапка и фильтры ---------- */
  const onFilters = e => {
    const b = e.target.closest('[data-filter]');
    if (b) store.setUi({ healthFilter: b.dataset.filter });
  };
  const onSearch = debounce(e => store.setUi({ healthSearch: e.target.value }), 200);
  const onSort = () => {
    openSortSheet({
      title: t('sort.title'),
      options: healthSortOptions(),
      value: ui().healthSort, dir: ui().healthSortDir,
      onChange: ({ key, dir }) => store.setUi({ healthSort: key, healthSortDir: dir }),
    });
  };
  const onBack = () => router.navigate('/settings');
  const onFixTitles = () => flow.fixTitles();
  const onNormalize = () => flow.normalize();
  const onCancel = () => flow.cancel();
  refs.filters.addEventListener('click', onFilters);
  refs.search.addEventListener('input', onSearch);
  refs.sort.addEventListener('click', onSort);
  refs.back.addEventListener('click', onBack);
  refs.fixTitles.addEventListener('click', onFixTitles);
  refs.normalize.addEventListener('click', onNormalize);
  refs.renameCancel.addEventListener('click', onCancel);
  const un = store.subscribe(['library', 'ui'], refreshDebounced,
    s => [s.library.tracks, s.ui.healthFilter, s.ui.healthSearch, s.ui.healthSort, s.ui.healthSortDir]);
  refresh();
  console.log('[Health] экран открыт (разметка/дашборд/массовые операции вынесены)');
  return () => {
    alive = false;
    un();
    refs.filters.removeEventListener('click', onFilters);
    refs.search.removeEventListener('input', onSearch);
    refs.sort.removeEventListener('click', onSort);
    refs.back.removeEventListener('click', onBack);
    refs.fixTitles.removeEventListener('click', onFixTitles);
    refs.normalize.removeEventListener('click', onNormalize);
    refs.renameCancel.removeEventListener('click', onCancel);
    flow.destroy();      // отмена цикла между файлами + полоса
    dash.destroy();
    list.destroy();
    vlist.destroy();
    covers.destroy();
  };
}
export default { mount };