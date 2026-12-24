// js/views/graph/engine.js
/* ============================================================
ONYX · ОСТРОВА СВЯЗЕЙ · ДВИЖОК (ФАСАД + ОРКЕСТРАЦИЯ).
Бывший монолит (~500 строк) держал физику, камеру, геометрию и
отрисовку в одном замыкании. Теперь:
graph/physics.js   силы, коллизии, интеграция, alpha, сид
graph/camera.js    координаты, zoom/pan/fit/focus
graph/geometry.js  оболочка острова, сглаживание, монограмма
graph/painter.js   проходы canvas, палитра, DPR, экспорт
Здесь только сборка и состояние сцены: узлы/рёбра/острова/мосты,
фокус, поиск, радиусы и перенос позиций между пересборками.

КОНТРАКТ НЕ ИЗМЕНИЛСЯ: setData/setParams/tick/render/resize/pick/
toWorld/toScreen/zoomAt/panBy/fit/focusNode/setFocus/setSearch/
exportBlob + геттеры. Потребители (graphView, gestures, detail)
не знают о внутренностях.
============================================================ */
import { clamp } from '../../utils/helpers.js';
import { createPhysics } from './physics.js';
import { createCamera } from './camera.js';
import { createPainter } from './painter.js';

export function createGraphEngine(canvas, { tileOf = () => null } = {}) {
  const painter = createPainter(canvas);
  if (!painter) { console.warn('[GraphEngine] canvas 2d недоступен — карта не смонтирована'); return null; }

  const physics = createPhysics();
  const camera = createCamera();

  let nodes = [], links = [], islands = [], islandOf = new Map(), bridges = new Set();
  let byId = new Map();
  let hoverId = null, selectedId = null, query = '';
  let neighbors = new Set(), matches = new Set();
  let dragId = null;

  const P = {
    nodeScale: 1, sizeBy: 'tracks', labels: 'auto', paletteMode: 'islands',
    glow: true, hulls: true, avatars: true, bridges: true,
  };

  function metricOf(n) {
    if (P.sizeBy === 'links') return n.degree || 0;
    if (P.sizeBy === 'albums') return n.albumCount || 0;
    return n.count || 0;
  }
  function radiusOf(n) {
    return clamp((6 + Math.sqrt(Math.max(1, metricOf(n))) * 3.4) * P.nodeScale, 4, 40 * P.nodeScale);
  }

  function rebuildFocus() {
    neighbors = new Set();
    const id = hoverId || selectedId;
    if (!id) return;
    neighbors.add(id);
    for (const l of links) {
      if (l.source === id) neighbors.add(l.target);
      else if (l.target === id) neighbors.add(l.source);
    }
  }
  function rebuildMatches() {
    matches = new Set();
    if (!query) return;
    const q = query.toLowerCase();
    for (const n of nodes) {
      if (n.name.toLowerCase().includes(q) || (n.names || []).some(x => String(x).toLowerCase().includes(q))) matches.add(n.id);
    }
  }

  function setData(data) {
    const prev = byId;
    islands = data.islands || [];
    islandOf = data.islandOf || new Map();
    const fresh = [];
    nodes = (data.nodes || []).map(n => {
      const old = prev.get(n.id);
      const node = { ...n, x: old ? old.x : 0, y: old ? old.y : 0, vx: old ? old.vx : 0, vy: old ? old.vy : 0, fx: null, fy: null, r: 0 };
      node.r = radiusOf(node);
      if (!old) fresh.push(node);
      return node;
    });
    if (fresh.length) physics.seedPositions(fresh, islandOf);
    byId = new Map(nodes.map(n => [n.id, n]));
    links = data.links || [];
    bridges = data.bridges || new Set();
    if (selectedId && !byId.has(selectedId)) selectedId = null;
    if (hoverId && !byId.has(hoverId)) hoverId = null;
    rebuildFocus();
    rebuildMatches();
    physics.reheat(0.9);
  }

  function setParams(patch) {
    Object.assign(P, patch);
    physics.setParams(patch);
    if (patch.nodeScale != null || patch.sizeBy != null) {
      for (const n of nodes) n.r = radiusOf(n);
      physics.reheat(0.5);
    }
    if (patch.charge != null || patch.linkDist != null || patch.gravity != null) physics.reheat(0.5);
  }

  function scene() {
    return {
      cam: camera.state, nodes, links, islands, islandOf, byId, bridges,
      params: P, focusId: hoverId || selectedId, selectedId,
      neighbors, matches, query, tileOf,
    };
  }

  function pick(sx, sy) {
    const w = camera.toWorld(sx, sy);
    let best = null, bestD = 1e9;
    for (const n of nodes) {
      const d = Math.hypot(n.x - w.x, n.y - w.y);
      if (d <= n.r + 6 / camera.k && d < bestD) { best = n; bestD = d; }
    }
    return best;
  }

  return {
    setData, setParams,
    setPalette: (pal, lp, base) => painter.setPalette(pal, lp, base),
    resize(w, h) { camera.resize(w, h); painter.resize(canvas, w, h); },
    render() { painter.draw(scene()); },
    tick() { return physics.step(nodes, links, byId, islandOf); },
    reheat: v => physics.reheat(v),
    get alpha() { return physics.alpha; },
    get paused() { return physics.paused; },
    set paused(v) { physics.paused = v; },
    get zoom() { return camera.k; },
    setZoom: k => camera.setZoom(k),
    toWorld: (x, y) => camera.toWorld(x, y),
    toScreen: (x, y) => camera.toScreen(x, y),
    zoomAt: (x, y, f) => camera.zoomAt(x, y, f),
    panBy: (dx, dy) => camera.panBy(dx, dy),
    fit() { camera.fit(nodes); },
    focusNode(id) { camera.focus(byId.get(id)); },
    pick,
    dragTo(id, sx, sy) {
      const n = byId.get(id);
      if (!n) return;
      const w = camera.toWorld(sx, sy);
      n.fx = w.x; n.fy = w.y;
      dragId = id;
      physics.reheat(0.3);
    },
    dragEnd() {
      if (!dragId) return;
      const n = byId.get(dragId);
      if (n) { n.fx = null; n.fy = null; }
      dragId = null;
      physics.reheat(0.2);
    },
    reshuffle() { physics.reshuffle(nodes, islandOf); },
    setFocus(h, s) { hoverId = h; selectedId = s; rebuildFocus(); },
    setSearch(q) { query = String(q || '').trim(); rebuildMatches(); },
    exportBlob: () => painter.exportBlob(scene()),
    get nodes() { return nodes; },
    get links() { return links; },
    get islands() { return islands; },
    get islandOf() { return islandOf; },
    get bridges() { return bridges; },
    get byId() { return byId; },
    get selectedId() { return selectedId; },
    get hoverId() { return hoverId; },
    get params() { return { ...P }; },
  };
}

export default { createGraphEngine };