// js/services/collections/artistIndex.js
/* ============================================================
ONYX · ПРОФИЛИ ИСПОЛНИТЕЛЕЙ — производный индекс.
Выделено из services/collectionService.js. Не персистится:
состав решают теги, поэтому правка тегов мгновенно меняет профиль.
Ключ = нормализованное имя (lowercase). Трек попадает к артисту,
если он автор ИЛИ фитующий (один раз на трек).
Мемоизация по ССЫЛКЕ library.tracks; событие 'onyx:artists-changed'
сбрасывает кэш (объединение/разъединение профилей).
ОБЪЕДИНЕНИЕ (artistMergeService): ключи одной группы сворачиваются
в комбинированный профиль — key/id = первичный ключ, merged:true,
keys/names/members; trackIds — union с дедупликацией (трек с обоими
именами считается ОДИН раз), count/duration/main/feat по union.
byKey резолвит ЛЮБОЙ ключ участника → объединённая группа, поэтому
старые deep-links и кликабельные имена плеера ведут на канонический
профиль без изменений роутера.
normKey — единый владелец нормализации ключа (его же берёт
artistOrder для ключей сохранённого порядка).
ПОВЕДЕНИЕ НЕ МЕНЯЛОСЬ.
============================================================ */
import store from '../../store.js';
import { parseCredits } from '../../utils/credits.js';
import mergeService from '../artistMergeService.js';

let artistCache = { ref: null, list: [], byKey: new Map() };

export function normKey(key) {
  return String(key || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/* Конфигурация объединения изменилась — индекс обязан пересобраться. */
try {
  window.addEventListener('onyx:artists-changed', () => {
    artistCache = { ref: null, list: [], byKey: new Map() };
    console.log('[Collections] индекс исполнителей сброшен (объединение профилей)');
  });
} catch (_) { /* noop */ }

export function artists() {
  const tracks = store.get().library.tracks;
  if (artistCache.ref === tracks) return artistCache.list;

  const map = new Map();
  for (const tr of tracks) {
    let c;
    try { c = parseCredits(tr); } catch (_) { continue; }
    const mains = new Set(c.artists.map(n => n.toLowerCase()));
    const seen = new Set();
    for (const name of [...c.artists, ...c.featured]) {
      const key = name.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      let g = map.get(key);
      if (!g) {
        g = {
          id: 'artist:' + key, key, name,
          trackIds: [], count: 0, duration: 0,
          mainCount: 0, featCount: 0, albumSet: new Set(), coverTrack: null,
        };
        map.set(key, g);
      }
      g.trackIds.push(tr.id);
      g.count++;
      g.duration += tr.duration || 0;
      if (mains.has(key)) g.mainCount++; else g.featCount++;
      for (const al of c.albums) g.albumSet.add(al.toLowerCase());
      if (!g.coverTrack || (!g.coverTrack.coverKey && tr.coverKey)) g.coverTrack = tr;
    }
  }

  /* --- сворачивание объединённых профилей --- */
  const merges = mergeService.groups();
  for (const mg of merges) {
    const primary = mg.keys[0];
    const members = mg.keys.map(k => map.get(k)).filter(Boolean);
    if (!members.length) continue;   // под этими именами сейчас нет треков

    const keySet = new Set(mg.keys);
    const seen = new Set();
    const trackIds = [];
    let duration = 0, mainCount = 0, featCount = 0;
    const albumSet = new Set();
    let coverTrack = null;

    for (const m of members) {
      for (const id of m.trackIds) {
        if (seen.has(id)) continue;   // трек с обоими именами — ОДИН раз
        seen.add(id);
        const tr = store.findTrack(id);
        if (!tr) continue;
        trackIds.push(id);
        duration += tr.duration || 0;
        let c = null;
        try { c = parseCredits(tr); } catch (_) { c = null; }
        const mains = c ? new Set(c.artists.map(n => n.toLowerCase())) : null;
        const isMain = mains ? mg.keys.some(k => mains.has(k)) : false;
        if (isMain) mainCount++; else featCount++;
        if (c) for (const al of c.albums) albumSet.add(al.toLowerCase());
        if (!coverTrack || (!coverTrack.coverKey && tr.coverKey)) coverTrack = tr;
      }
    }
    if (!trackIds.length) continue;

    const primaryMember = members.find(m => m.key === primary) || null;
    /* Имя группы в приоритете; fallback-ключ (lowercase) заменяем
       настоящим именем участника, если оно есть. */
    const name = (mg.name && mg.name !== primary)
      ? mg.name
      : (primaryMember ? primaryMember.name : mg.name) || primary;
    const names = [name, ...members.map(m => m.name).filter(n => normKey(n) !== normKey(name))];

    const combined = {
      id: 'artist:' + primary,
      key: primary,
      name,
      merged: true,
      mergeId: mg.id,
      keys: mg.keys.slice(),
      names,
      memberCount: mg.keys.length,
      members: members.map(m => ({ key: m.key, name: m.name, count: m.count })),
      trackIds,
      count: trackIds.length,
      duration,
      mainCount,
      featCount,
      albumCount: albumSet.size,
      coverTrack,
      description: '',
    };
    mg.keys.forEach(k => map.delete(k));
    map.set(primary, combined);
    void keySet;
  }

  const list = [...map.values()].map(g => {
    if (g.merged) return g;
    const { albumSet, ...rest } = g;
    return { ...rest, albumCount: albumSet.size, description: '' };
  });

  /* byKey: канонический ключ + ВСЕ ключи участников объединённых групп. */
  const byKey = new Map();
  for (const g of list) {
    byKey.set(g.key, g);
    if (g.merged) for (const k of g.keys) byKey.set(k, g);
  }

  artistCache = { ref: tracks, list, byKey };
  console.log('[Collections] индекс исполнителей:', list.length,
    merges.length ? '(объединённых групп: ' + merges.length + ')' : '');
  return list;
}

export function artistByKey(key) {
  artists();
  return artistCache.byKey.get(normKey(key)) || null;
}

export default { artists, artistByKey, normKey };