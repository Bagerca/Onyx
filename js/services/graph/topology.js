// js/services/graph/topology.js
/* ============================================================
ONYX · ОСТРОВА СВЯЗЕЙ · ТОПОЛОГИЯ (чистые графовые алгоритмы).
Выделено из artistGraphService.js. Ни Store, ни DOM — только
массивы узлов и рёбер, поэтому алгоритмы проверяемы отдельно.

· filterLinks — ЕДИНЫЙ владелец фильтра видов и порога. Экран,
  острова и мосты считают по одному и тому же массиву рёбер:
  двойного фильтра (когда острова жили по прошлым рёбрам) нет;
· computeIslands — компоненты связности (union-find);
· findBridges — мосты Тарьяна: ребро, без которого остров
  распадается. Рёбра уникальны по паре, поэтому пропуск родителя
  по индексу ребра корректен;
· degrees — сумма видимых весов на узел (метрика «по связям»).
============================================================ */

/** Виды связей + порог. Возвращает НОВЫЕ объекты с vw/dashed. */
export function filterLinks(links, { feats = true, albums = false, minLinks = 1 } = {}) {
  const out = [];
  for (const p of (links || [])) {
    const af = (p.author || 0) + (feats ? (p.feat || 0) : 0);
    const al = albums ? (p.album || 0) : 0;
    const vw = af + al;
    if (vw < minLinks || (af === 0 && al === 0)) continue;
    out.push({ ...p, vw, dashed: af === 0 && al > 0, bridge: false });
  }
  return out;
}

/** Компоненты связности. of: id → индекс острова. */
export function computeIslands(nodes, links) {
  const parent = new Map((nodes || []).map(n => [n.id, n.id]));
  const find = x => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r);
    let c = x;
    while (parent.get(c) !== r) { const nx = parent.get(c); parent.set(c, r); c = nx; }
    return r;
  };
  for (const l of (links || [])) {
    if (!parent.has(l.source) || !parent.has(l.target)) continue;
    const a = find(l.source), b = find(l.target);
    if (a !== b) parent.set(a, b);
  }
  const groups = new Map();
  for (const n of (nodes || [])) {
    const r = find(n.id);
    let g = groups.get(r);
    if (!g) { g = { members: [], top: n, size: 0 }; groups.set(r, g); }
    g.members.push(n.id);
    g.size += n.count || 1;
    if ((n.count || 0) > (g.top.count || 0)) g.top = n;
  }
  const arr = [...groups.values()].sort((a, b) => b.members.length - a.members.length || b.size - a.size);
  const islands = arr.map((g, i) => ({ id: i, members: g.members, top: g.top.name, size: g.size }));
  const of = new Map();
  arr.forEach((g, i) => { for (const id of g.members) of.set(id, i); });
  return { islands, of };
}

/** Мосты: индексы рёбер в переданном массиве links. */
export function findBridges(nodes, links) {
  const n = (nodes || []).length;
  const out = new Set();
  if (!n || !(links || []).length) return out;
  const idx = new Map(nodes.map((nd, i) => [nd.id, i]));
  const adj = Array.from({ length: n }, () => []);
  links.forEach((l, li) => {
    const a = idx.get(l.source), b = idx.get(l.target);
    if (a == null || b == null) return;
    adj[a].push([b, li]);
    adj[b].push([a, li]);
  });
  const disc = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  let timer = 0;
  const dfs = (u, pe) => {
    disc[u] = low[u] = timer++;
    for (const [v, li] of adj[u]) {
      if (li === pe) continue;
      if (disc[v] !== -1) { if (disc[v] < low[u]) low[u] = disc[v]; continue; }
      dfs(v, li);
      if (low[v] < low[u]) low[u] = low[v];
      if (low[v] > disc[u]) out.add(li);
    }
  };
  for (let i = 0; i < n; i++) if (disc[i] === -1) dfs(i, -1);
  return out;
}

/** Сумма видимых весов на узел. */
export function degrees(links) {
  const map = new Map();
  for (const l of (links || [])) {
    map.set(l.source, (map.get(l.source) || 0) + (l.vw || 1));
    map.set(l.target, (map.get(l.target) || 0) + (l.vw || 1));
  }
  return map;
}

export default { filterLinks, computeIslands, findBridges, degrees };