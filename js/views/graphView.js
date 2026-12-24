// js/views/graphView.js
/* ============================================================
ONYX · ОСТРОВА СВЯЗЕЙ (#/graph) — ОРКЕСТРАТОР.
Живая карта коллабораций библиотеки: острова-компании, узлы
исполнителей с АВАТАРАМИ, связи соавторства/фитов/альбомов и
МОСТЫ — единственные рёбра, держащие кусок острова вместе.

ИЗМЕНЕНО (декомпозиция): файл держал разметку, 18 контролов,
карточку, жесты, палитру, настройки и движок в одном замыкании.
Теперь он только собирает модули и владеет политикой экрана:
graph/dom.js        разметка + refs (классы 1:1)
graph/prefs.js      дефолты, персист, ЕДИНЫЙ маппинг ползунков
graph/palette.js    токены темы → 8 оттенков + цвета связей
graph/engine.js     фасад движка (physics/camera/painter/geometry)
graph/avatars.js    тайлы аватаров (artistAvatarService)
graph/gestures.js   pan / pinch / drag / hover / wheel
graph/controls.js   панель через components/controls.js
graph/detail.js     карточка исполнителя
services/graph/*    модель и топология (острова, мосты, степени)

Здесь остались: выбор субъекта,dirty/fitted, порядок пересборки,
подписки Store/события, rAF-цикл, экспорт и cleanup.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import player from '../components/player.js';
import fileService from '../services/fileService.js';
import { buildGraph, filterLinks, computeIslands, findBridges, degrees } from '../services/artistGraphService.js';
import { createSearchBar } from '../components/searchBar.js';
import { searchRowHtml } from '../components/trackCard.js';
import { renderEmpty } from '../components/emptyState.js';
import { toast } from '../components/modal.js';
import { icon } from '../utils/icons.js';
import { esc, debounce, clamp } from '../utils/helpers.js';
import { ARTIST_RULES, rankSearch } from '../utils/search.js';
import perf from '../utils/perf.js';
import { t, plural } from '../utils/strings.js';
import { openAvatarsSheet } from './collections/artist/avatars.js';
import { buildGraphDom } from './graph/dom.js';
import { DEFAULTS, loadPrefs, savePrefs, engineParams, fromSlider, toSlider } from './graph/prefs.js';
import { readPalette } from './graph/palette.js';
import { createGraphEngine } from './graph/engine.js';
import { createGraphAvatars } from './graph/avatars.js';
import { createGestures } from './graph/gestures.js';
import { createGraphDetail } from './graph/detail.js';
import { createGraphControls } from './graph/controls.js';

export function mount(outlet) {
  if (!store.get().library.tracks.length) {
    const el = document.createElement('section');
    el.className = 'view';
    const box = document.createElement('div');
    el.appendChild(box);
    renderEmpty(box, {
      icon: 'merge', beacon: true,
      title: t('graph.empty.title'), text: t('graph.empty.text'),
      actions: [{ label: t('graph.empty.action'), icon: 'music', kind: 'primary', onClick: () => router.navigate('/library') }],
    });
    outlet.appendChild(el);
    return () => {};
  }

  let alive = true, raf = 0, dirty = true, fitted = false, exporting = false;
  let prefs = loadPrefs();
  const persist = debounce(() => savePrefs(prefs), 300);
  let selectedId = null, hoverId = null;
  let lastSource = store.get().library.source;

  const { el: view, refs } = buildGraphDom();
  outlet.appendChild(view);

  /* ---------- аватары и движок ---------- */
  const avatars = createGraphAvatars({
    onReady: id => { dirty = true; if (id === selectedId) detail.render(selectedId); },
  });
  avatars.setEnabled(prefs.avatars);

  const engine = createGraphEngine(refs.canvas, {
    tileOf: n => (prefs.avatars ? (avatars.get(n) && avatars.get(n).tile) : null),
  });
  if (!engine) {
    renderEmpty(refs.stage, { icon: 'alert', tone: 'danger', title: t('graph.noCanvas'), text: t('graph.empty.text') });
    return () => { avatars.destroy(); };
  }

  function applyPalette() {
    const p = readPalette();
    engine.setPalette(p.hues, p.links, p.base);
    dirty = true;
  }
  applyPalette();

  /* ---------- карточка исполнителя ---------- */
  const detail = createGraphDetail({
    el: refs.detail,
    engine,
    avatars,
    getPrefs: () => prefs,
    onSelect: id => select(id),
    onPlay: n => {
      const ids = (n.trackIds || []).filter(id => store.findTrack(id));
      if (!ids.length) { toast(t('graph.playEmpty'), 'warning'); return; }
      player.setQueue(ids, ids[0]);
      toast(t('toast.folderPicked', { name: n.name, n: ids.length }), 'success', 2200);
    },
    onProfile: n => router.navigate('/artists/' + encodeURIComponent(n.id)),
    onFocus: n => { engine.focusNode(n.id); syncZoom(); dirty = true; },
    onAvatars: n => { openAvatarsSheet(n).catch(e => console.error('[Graph] шторка аватаров:', e)); },
  });

  /* ---------- пересборка сцены ---------- */
  function computeScene() {
    const raw = buildGraph({ minTracks: prefs.minTracks, maxNodes: prefs.maxNodes });
    let nodes = raw.nodes;
    let links = filterLinks(raw.links, { feats: prefs.feats, albums: prefs.albums, minLinks: prefs.minLinks });
    let { islands, of } = computeIslands(nodes, links);

    if (prefs.islandFocus && selectedId && of.has(selectedId)) {
      const keep = new Set(islands[of.get(selectedId)].members);
      nodes = nodes.filter(n => keep.has(n.id));
      const ids = new Set(nodes.map(n => n.id));
      links = links.filter(l => ids.has(l.source) && ids.has(l.target));
      ({ islands, of } = computeIslands(nodes, links));
    } else if (prefs.islandFocus && selectedId) {
      selectedId = null;   // узел ушёл под фильтром — фокус снимаем
    }

    const bridges = findBridges(nodes, links);
    links.forEach((l, i) => { l.bridge = bridges.has(i); });
    const deg = degrees(links);
    for (const n of nodes) n.degree = deg.get(n.id) || 0;
    return { nodes, links, islands, of, bridges };
  }

  function syncZoom() { controls.setZoom(engine.zoom); }

  function refresh() {
    if (!alive) return;
    const src = store.get().library.source;
    if (src !== lastSource) { lastSource = src; avatars.invalidate(); }

    const g = computeScene();
    engine.setParams(engineParams(prefs));
    engine.setData({ nodes: g.nodes, links: g.links, islands: g.islands, islandOf: g.of, bridges: g.bridges });
    if (prefs.avatars) avatars.load(g.nodes);

    refs.chips.innerHTML = [
      ['user', g.nodes.length, t('graph.chip.artists')],
      ['merge', g.links.length, t('graph.chip.links')],
      ['grid', g.islands.length, t('graph.chip.islands')],
      ['wave', g.bridges.size, t('graph.chip.bridges')],
    ].map(([ic, n, label]) => `<span class="gchip">${icon(ic)}<b>${n}</b><span>${esc(label)}</span></span>`).join('');
    refs.lonely.classList.toggle('hidden', g.links.length > 0 || !g.nodes.length);

    if (selectedId && !engine.byId.has(selectedId)) selectedId = null;
    engine.setFocus(hoverId, selectedId);

    if (!fitted && g.nodes.length) {
      fitted = true;
      requestAnimationFrame(() => { if (alive) { engine.fit(); syncZoom(); dirty = true; } });
    }
    syncZoom();
    detail.render(selectedId);
    dirty = true;
  }
  const refreshDebounced = debounce(refresh, 140);

  function select(id) {
    selectedId = id;
    engine.setFocus(hoverId, selectedId);
    if (prefs.islandFocus) refreshDebounced();
    detail.render(selectedId);
    dirty = true;
  }

  /* ---------- тултип ---------- */
  function showTooltip(n, sx, sy) {
    if (!n) { refs.tooltip.classList.add('hidden'); return; }
    refs.tooltip.innerHTML = `<b>${esc(n.name)}</b><span>${n.count} ${plural('tracks', n.count)} · ${n.degree} ${esc(t('graph.detail.links'))}</span>`;
    const r = refs.canvas.getBoundingClientRect();
    const x = clamp(sx + 14, 8, Math.max(8, r.width - 200));
    const y = clamp(sy - 44, 8, Math.max(8, r.height - 62));
    refs.tooltip.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    refs.tooltip.classList.remove('hidden');
  }

  /* ---------- панель управления ---------- */
  const controls = createGraphControls({
    container: refs.controls,
    prefs,
    onChange: (key, value) => {
      prefs[key] = value;
      persist();
      if (key === 'zoom') { engine.setZoom(fromSlider.zoom(value)); dirty = true; return; }
      if (key === 'charge' || key === 'linkDist' || key === 'gravity' || key === 'nodeScale'
        || key === 'sizeBy' || key === 'labels' || key === 'palette' || key === 'glow'
        || key === 'hulls' || key === 'bridges') {
        engine.setParams(engineParams(prefs));
        dirty = true;
        return;
      }
      if (key === 'avatars') {
        avatars.setEnabled(value);
        if (value) avatars.load(engine.nodes);
        engine.setParams(engineParams(prefs));
        detail.render(selectedId);
        dirty = true;
        return;
      }
      if (key === 'islandFocus' && value && !selectedId) toast(t('graph.islandFocusNeed'), 'info', 2600);
      refresh();
    },
    onAction: name => {
      if (name === 'shuffle') {
        engine.reshuffle(); engine.fit(); syncZoom(); dirty = true;
        toast(t('graph.shuffleDone'), 'info', 1500);
        return;
      }
      if (name === 'reset') { resetAll(); return; }
      if (name === 'avatars') {
        avatars.invalidate();
        avatars.setEnabled(prefs.avatars);
        if (prefs.avatars) avatars.load(engine.nodes);
        detail.render(selectedId);
        dirty = true;
        toast(t('graph.avatarsReloaded'), 'info', 1800);
        return;
      }
      if (name === 'export') doExport();
    },
  });

  function resetAll() {
    prefs = { ...DEFAULTS };
    persist();
    controls.syncAll(prefs);
    avatars.setEnabled(prefs.avatars);
    engine.paused = false;
    syncPauseBtn();
    refresh();
    engine.reshuffle(); engine.fit(); syncZoom(); dirty = true;
    toast(t('graph.resetDone'), 'info', 1600);
  }

  /* ---------- поиск (общий searchBar + ARTIST_RULES) ---------- */
  const sb = createSearchBar({
    placeholder: t('graph.search'),
    suggest: q => rankSearch(engine.nodes, q, ARTIST_RULES, { limit: 6 }),
    renderRow: (n, active) => searchRowHtml({
      id: n.id, active,
      cover: avatars.getUrl(n) ? `<img src="${avatars.getUrl(n)}" alt="">` : icon('user'),
      title: n.name,
      sub: esc(t('artists.roles', { main: n.mainCount, feat: n.featCount })),
      dur: n.duration,
    }),
    onSearch: q => { engine.setSearch(q); dirty = true; },
    onPick: n => { select(n.id); engine.focusNode(n.id); syncZoom(); dirty = true; },
  });
  refs.searchSlot.appendChild(sb.el);

  /* ---------- жесты ---------- */
  const gestures = createGestures({
    canvas: refs.canvas,
    stage: refs.stage,
    engine,
    onSelect: id => select(id),
    onHover: id => { hoverId = id; engine.setFocus(hoverId, selectedId); },
    onTooltip: showTooltip,
    onZoomChange: () => syncZoom(),
    onDirty: () => { dirty = true; },
  });

  /* ---------- шапка ---------- */
  const onBack = () => router.back('/settings');
  const onFit = () => { engine.fit(); syncZoom(); dirty = true; };
  function syncPauseBtn() {
    const p = engine.paused;
    refs.pause.innerHTML = icon(p ? 'play' : 'pause');
    refs.pause.setAttribute('aria-pressed', String(p));
    refs.pause.setAttribute('aria-label', p ? t('graph.resume') : t('graph.pause'));
    refs.pause.title = p ? t('graph.resume') : t('graph.pause');
    refs.pause.classList.toggle('is-on', p);
  }
  const onPause = () => { engine.paused = !engine.paused; syncPauseBtn(); dirty = true; };
  async function doExport() {
    if (exporting) return;
    exporting = true;
    refs.export.disabled = true;
    try {
      const blob = await engine.exportBlob();
      await fileService.exportBlob('onyx-graph.png', blob);
      toast(t('graph.exported'), 'success');
      console.log('[Graph] экспорт PNG:', blob.size, 'Б');
    } catch (e) {
      console.error('[Graph] экспорт не удался:', e);
      toast(t('graph.exportFail'), 'error');
    } finally {
      exporting = false;
      if (alive) refs.export.disabled = false;
    }
  }
  refs.back.addEventListener('click', onBack);
  refs.fit.addEventListener('click', onFit);
  refs.pause.addEventListener('click', onPause);
  refs.export.addEventListener('click', doExport);
  syncPauseBtn();

  /* ---------- размер, цикл, подписки ---------- */
  const measure = () => {
    const r = refs.stage.getBoundingClientRect();
    engine.resize(r.width, r.height);
    dirty = true;
  };
  const ro = new ResizeObserver(measure);
  ro.observe(refs.stage);
  measure();

  let frameSkip = false;
  const loop = () => {
    raf = requestAnimationFrame(loop);
    if (!alive || document.hidden) return;
    frameSkip = !frameSkip;
    const active = !engine.paused && engine.alpha > 0.003;
    if (active && (!perf.isLow() || frameSkip)) { engine.tick(); dirty = true; }
    if (dirty) { engine.render(); dirty = false; }
  };
  raf = requestAnimationFrame(loop);

  const un1 = store.subscribe(['library'], refreshDebounced, s => [s.library.tracks, s.library.source]);
  const onArtistsChanged = () => { avatars.invalidate(); refreshDebounced(); };
  window.addEventListener('onyx:artists-changed', onArtistsChanged);
  const onCoversInvalidated = () => {
    avatars.invalidate();
    if (prefs.avatars) avatars.load(engine.nodes);
    dirty = true;
  };
  window.addEventListener('onyx:covers-invalidated', onCoversInvalidated);
  const onTheme = () => applyPalette();
  window.addEventListener('onyx:accent', onTheme);
  const mo = new MutationObserver(onTheme);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode', 'data-theme'] });
  const onPerf = () => { applyPalette(); measure(); };
  window.addEventListener('onyx:perf', onPerf);
  const onVis = () => { if (!document.hidden) dirty = true; };
  document.addEventListener('visibilitychange', onVis);

  refresh();
  console.log('[Graph] острова связей открыты:', engine.nodes.length, 'узлов ·',
    engine.links.length, 'связей ·', engine.islands.length, 'островов');

  // TODO: Future Enhancement — экспорт SVG и «закрепить остров» поверх той же модели.
  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    ro.disconnect();
    mo.disconnect();
    un1();
    window.removeEventListener('onyx:artists-changed', onArtistsChanged);
    window.removeEventListener('onyx:covers-invalidated', onCoversInvalidated);
    window.removeEventListener('onyx:accent', onTheme);
    window.removeEventListener('onyx:perf', onPerf);
    document.removeEventListener('visibilitychange', onVis);
    refs.back.removeEventListener('click', onBack);
    refs.fit.removeEventListener('click', onFit);
    refs.pause.removeEventListener('click', onPause);
    refs.export.removeEventListener('click', doExport);
    gestures.destroy();
    controls.destroy();
    detail.destroy();
    sb.destroy();
    avatars.destroy();
    console.log('[Graph] экран закрыт, ресурсы освобождены');
  };
}

export default { mount };