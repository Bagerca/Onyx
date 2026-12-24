// js/services/queueContext.js
/* ============================================================
ONYX · Контекст очереди — откуда пришёл трек и что играть после.
Очередь стала ЯВНЫМ списком намерения: в ней лежит только то, что
пользователь добавил сам (или запустил), а не содержимое папки.
Когда очередь заканчивается, воспроизведение продолжается из
ТОГО списка, откуда пришёл последний играющий трек.

Источник (source) — лёгкий дескриптор, а не копия списка:
· {kind:'library'}            — глобальная библиотека в текущем
                                порядке экрана (сортировка/сид);
· {kind:'album', key}         — коллекция-альбом (ручной порядок);
· {kind:'artist', key}        — профиль исполнителя (ручной порядок);
· {kind:'list', ids, name}    — снимок порядка конкретного экрана.

В Store хранится по одному дескриптору на трек очереди, поэтому
五千 треков библиотеки не копируются в каждый элемент.

Модуль не знает про плеер и DOM: только Store + collectionService.
Обратных импортов нет — циклов не возникает.
============================================================ */
import store from '../store.js';
import collectionService from './collectionService.js';
import { TRACK_CMP, makeSort } from '../utils/sorters.js';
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

/** Человекочитаемое имя источника для интерфейса. */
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

/** Упорядоченные id источника (порядок = то, что видит пользователь). */
export function idsOf(src) {
  const s = normalize(src);
  try {
    if (s.kind === 'album') {
      const c = collectionService.get(s.key);
      return c ? (c.trackIds || []).filter(id => store.findTrack(id)) : [];
    }
    if (s.kind === 'artist') {
      const g = collectionService.artistByKey(s.key);
      return g ? collectionService.artistTracks(g).map(tr => tr.id) : [];
    }
    if (s.kind === 'list') return s.ids.filter(id => store.findTrack(id));
    const ui = store.get().ui;
    return store.get().library.tracks.slice()
      .sort(makeSort(TRACK_CMP, ui.sort, ui.sortDir, 'title', ui.sortSeed))
      .map(tr => tr.id);
  } catch (e) {
    console.warn('[QueueCtx] idsOf:', e && e.message);
    return [];
  }
}

/**
 * Следующий трек ПОСЛЕ id в источнике, пропуская уже стоящие в очереди.
 * @returns {string|null} null — источник исчерпан.
 */
export function nextAfter(id, src, exclude = new Set()) {
  const list = idsOf(src);
  if (!list.length) return null;
  const i = list.indexOf(id);
  const from = i >= 0 ? i + 1 : 0;
  for (let k = from; k < list.length; k++) {
    const cand = list[k];
    if (cand && !exclude.has(cand) && store.findTrack(cand)) return cand;
  }
  return null;
}

export default { LIBRARY_SOURCE, normalize, label, idsOf, nextAfter };