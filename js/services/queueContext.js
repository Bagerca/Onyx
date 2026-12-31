// js/services/queueContext.js
/* ============================================================
ONYX · Контекст воспроизведения — ЕДИНЫЙ источник порядка списка.

ОДИН КОНТЕКСТ В МОМЕНТ ВРЕМЕНИ. Контекст — это список, который
пользователь слушает: библиотека в текущей сортировке экрана,
альбом, профиль исполнителя или снимок порядка конкретного экрана.
Ручная очередь («Далее») — НЕ второй конкурирующий список, а
ВСТАВКА внутри контекста: она играется сразу после текущего трека,
а когда исчерпана — воспроизведение продолжается в контексте С ТОГО
ЖЕ МЕСТА (якорь = последний трек, сыгранный из контекста).

Здесь только чистые операции над порядком:
· normalize/label   — канонический дескриптор и имя для интерфейса;
· liveId/liveIds    — доведение id после переименования (trackLineage);
· idsOf             — упорядоченные id контекста (+ детерминированный
  shuffle по сиду, чтобы «далее» и «назад» были зеркальны);
· nextAfter/prevBefore/nextWindow — соседи и окно (аддитивно).

ПОРЯДОК БИБЛИОТЕКИ мемоизирован по ссылке library.tracks и ключу
сортировки: 5000 треков не пересортировываются на каждое нажатие
«далее». Альбом/профиль/снимок дешёвые и НЕ кэшируются — ручной
порядок (reorder) обязан подхватываться сразу.

ИЗМЕНЕНО (унификация очереди и контекста): per-track карта
«queueSources» удалена как источник правды — продолжение больше не
зависит от того, откуда добавлен трек очереди. Добавлены prevBefore,
liveId/liveIds и shuffle-порядок по сиду (utils/shuffle.js).
Модуль не знает про плеер и DOM: только Store + collectionService.
============================================================ */
import store from '../store.js';
import collectionService from './collectionService.js';
import { TRACK_CMP, makeSort } from '../utils/sorters.js';
import { createShuffleCompare } from '../utils/shuffle.js';
import { currentIdOf } from '../utils/trackLineage.js';
import { t } from '../utils/strings.js';

export const LIBRARY_SOURCE = { kind: 'library', key: '', name: '' };

/** Привести произвольный ввод к каноническому дескриптору. */
export function normalize(src) {
  if (!src || typeof src !== 'object') return { ...LIBRARY_SOURCE };
  if (src.kind === 'list' && Array.isArray(src.ids)) {
    return { kind: 'list', key: '', name: String(src.name || ''), ids: src.ids.slice() };
  }
  if ((src.kind === 'album' || src.kind === 'artist') && src.key) {
    return { kind: src.kind, key: String(src.key), name: String(src.name || '') };
  }
  return { ...LIBRARY_SOURCE };
}

/** Человекочитаемое имя контекста для интерфейса. */
export function label(src) {
  const s = normalize(src);
  try {
    if (s.kind === 'album') {
      const c = collectionService.get(s.key);
      return (c && c.name) || s.name || t('queue.source.list');
    }
    if (s.kind === 'artist') {
      const g = collectionService.artistByKey(s.key);
      return (g && g.name) || s.name || t('queue.source.list');
    }
    if (s.kind === 'list') return s.name || t('queue.source.list');
  } catch (e) {
    console.warn('[QueueCtx] label:', e && e.message);
  }
  return t('queue.source.library');
}

/** id → живой id (преемственность rename + наличие в Store). */
export function liveId(id) {
  if (!id) return null;
  let cur = id;
  try { cur = currentIdOf(id) || id; }
  catch (e) { console.warn('[QueueCtx] lineage:', e && e.message); }
  return store.findTrack(cur) ? cur : null;
}

/** Список id → живые уникальные id в исходном порядке. */
export function liveIds(ids) {
  const out = [];
  const seen = new Set();
  for (const raw of (ids || [])) {
    const id = liveId(raw);
    if (id && !seen.has(id)) { seen.add(id); out.push(id); }
  }
  return out;
}

/* ---------- мемоизация порядка библиотеки ---------- */
let libRef = null, libKey = '', libIds = [];

function libraryIds() {
  const st = store.get();
  const tracks = st.library.tracks;
  const ui = st.ui;
  const key = [ui.sort, ui.sortDir, ui.sortSeed].join('|');
  if (libRef === tracks && libKey === key) return libIds;
  libIds = tracks.slice()
    .sort(makeSort(TRACK_CMP, ui.sort, ui.sortDir, 'title', ui.sortSeed))
    .map(tr => tr.id);
  libRef = tracks;
  libKey = key;
  return libIds;
}

/**
 * Упорядоченные id контекста.
 * @param {Object} src дескриптор контекста
 * @param {{shuffle?:boolean, seed?:number}} [o] детерминированный shuffle
 * @returns {string[]} ЖИВЫЕ id; массив нельзя мутировать (мемо библиотеки).
 */
export function idsOf(src, { shuffle = false, seed = 0 } = {}) {
  const s = normalize(src);
  let ids = [];
  try {
    if (s.kind === 'album') {
      const c = collectionService.get(s.key);
      ids = c ? liveIds(c.trackIds || []) : [];
    } else if (s.kind === 'artist') {
      const g = collectionService.artistByKey(s.key);
      ids = g ? liveIds(collectionService.artistTracks(g).map(tr => tr.id)) : [];
    } else if (s.kind === 'list') {
      ids = liveIds(s.ids);
    } else {
      ids = libraryIds();
    }
  } catch (e) {
    console.warn('[QueueCtx] idsOf:', e && e.message);
    ids = [];
  }
  if (!shuffle || ids.length < 3) return ids;
  /* Сид + id → стабильный ключ: порядок фиксирован, пока сид прежний,
     поэтому «назад» возвращает ровно тот трек, что играл до этого. */
  return ids.slice().sort(createShuffleCompare((Number(seed) >>> 0) || 1, id => id));
}

/** Следующий трек ПОСЛЕ id в контексте, пропуская exclude. */
export function nextAfter(id, src, exclude = new Set(), opts = {}) {
  const list = idsOf(src, opts);
  if (!list.length) return null;
  const i = list.indexOf(id);
  const from = i >= 0 ? i + 1 : 0;
  for (let k = from; k < list.length; k++) {
    const cand = list[k];
    if (cand && !exclude.has(cand)) return cand;
  }
  return null;
}

/** Предыдущий трек ПЕРЕД id в контексте, пропуская exclude. */
export function prevBefore(id, src, exclude = new Set(), opts = {}) {
  const list = idsOf(src, opts);
  if (!list.length) return null;
  const i = list.indexOf(id);
  const to = i >= 0 ? i : list.length;
  for (let k = to - 1; k >= 0; k--) {
    const cand = list[k];
    if (cand && !exclude.has(cand)) return cand;
  }
  return null;
}

/** Окно следующих count треков ПОСЛЕ id (аддитивно, для дозаправки). */
export function nextWindow(id, src, exclude = new Set(), count = 40, opts = {}) {
  const want = Math.max(0, Number(count) | 0);
  if (!want) return [];
  const list = idsOf(src, opts);
  const i = list.indexOf(id);
  const from = i >= 0 ? i + 1 : 0;
  const seen = new Set(exclude);
  if (id) seen.add(id);
  const out = [];
  for (let k = from; k < list.length && out.length < want; k++) {
    const cand = list[k];
    if (!cand || seen.has(cand)) continue;
    seen.add(cand);
    out.push(cand);
  }
  return out;
}

export default {
  LIBRARY_SOURCE, normalize, label, liveId, liveIds, idsOf,
  nextAfter, prevBefore, nextWindow,
};