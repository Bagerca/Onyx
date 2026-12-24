// js/services/graph/model.js
/* ============================================================
ONYX · ОСТРОВА СВЯЗЕЙ · МОДЕЛЬ (агрегация тегов в граф).
Выделено из artistGraphService.js: файл смешивал сборку данных
и графовые алгоритмы. Здесь только агрегация — ничего не знает
про DOM, канву и топологию.

Узлы = производные профили collectionService.artists(), поэтому
объединённые профили (artistMergeService) уже свёрнуты в один
узел, а ключи участников резолвятся в канонический.

Связи на пару исполнителей, веса накопительные:
· author — соавторство (оба основные авторы одного трека);
· feat   — автор × участник и участник × участник;
· album  — общие альбомы по всей библиотеке.
Фильтрацию видов и порога делает topology.filterLinks — здесь
сырые веса, чтобы фильтр можно было менять без пересбора.
============================================================ */
import store from '../../store.js';
import collectionService from '../collectionService.js';
import { parseCredits, artistKey } from '../../utils/credits.js';
import { hashId } from '../../utils/helpers.js';

/**
 * @param {{minTracks?:number, maxNodes?:number}} opts
 * @returns {{nodes:Array, links:Array, stats:Object}}
 */
export function buildGraph({ minTracks = 1, maxNodes = 240 } = {}) {
  const groups = collectionService.artists();

  /* Любой ключ участника → канонический ключ группы. */
  const rawToCanon = new Map();
  for (const g of groups) {
    const keys = (g.merged && Array.isArray(g.keys) && g.keys.length) ? g.keys : [g.key];
    for (const k of keys) rawToCanon.set(k, g.key);
  }
  const canonOf = name => rawToCanon.get(artistKey(name)) || null;

  const pairs = new Map();
  const ensurePair = (a, b) => {
    const key = a < b ? a + '|' + b : b + '|' + a;
    let p = pairs.get(key);
    if (!p) {
      p = { source: a < b ? a : b, target: a < b ? b : a, author: 0, feat: 0, album: 0, weight: 0 };
      pairs.set(key, p);
    }
    return p;
  };
  const bump = (a, b, kind) => { if (a && b && a !== b) ensurePair(a, b)[kind]++; };

  const albumArtists = new Map();
  const tracks = store.get().library.tracks || [];

  for (const tr of tracks) {
    let c;
    try { c = parseCredits(tr); } catch (_) { continue; }
    const mains = [...new Set(c.artists.map(canonOf).filter(Boolean))];
    const mainSet = new Set(mains);
    const feats = [...new Set(c.featured.map(canonOf).filter(Boolean))].filter(k => !mainSet.has(k));
    const all = [...mains, ...feats];

    for (let i = 0; i < mains.length; i++)
      for (let j = i + 1; j < mains.length; j++) bump(mains[i], mains[j], 'author');
    for (const m of mains) for (const f of feats) bump(m, f, 'feat');
    for (let i = 0; i < feats.length; i++)
      for (let j = i + 1; j < feats.length; j++) bump(feats[i], feats[j], 'feat');

    for (const al of (c.albums || [])) {
      const k = String(al || '').toLowerCase();
      if (!k) continue;
      let set = albumArtists.get(k);
      if (!set) { set = new Set(); albumArtists.set(k, set); }
      for (const id of all) set.add(id);
    }
  }

  /* Общие альбомы: +1 за каждый альбом, где встречаются оба. */
  for (const set of albumArtists.values()) {
    const ids = [...set];
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) bump(ids[i], ids[j], 'album');
  }

  const shown = groups
    .filter(g => (g.count || 0) >= minTracks)
    .sort((a, b) => (b.count || 0) - (a.count || 0))
    .slice(0, Math.max(8, maxNodes));
  const ids = new Set(shown.map(g => g.key));

  const nodes = shown.map(g => ({
    id: g.key,
    key: g.key,
    name: g.name,
    names: g.names || [g.name],
    members: g.members || null,
    keys: g.keys || null,
    merged: !!g.merged,
    mergeId: g.mergeId || null,
    count: g.count || 0,
    featCount: g.featCount || 0,
    mainCount: g.mainCount || 0,
    albumCount: g.albumCount || 0,
    duration: g.duration || 0,
    trackIds: g.trackIds || [],
    coverTrack: g.coverTrack || null,
    description: '',
    degree: 0,
    seed: (parseInt(hashId(g.key).slice(1), 36) >>> 0) || 1,
  }));

  const links = [];
  for (const p of pairs.values()) {
    if (!ids.has(p.source) || !ids.has(p.target)) continue;
    p.weight = p.author + p.feat + p.album;
    links.push(p);
  }

  return {
    nodes,
    links,
    stats: { artists: groups.length, shown: nodes.length, pairs: links.length, tracks: tracks.length },
  };
}

export default { buildGraph };