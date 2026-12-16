// js/utils/sorters.js
/* ============================================================
ONYX · Единый реестр сортировок. Карты компараторов + makeSort
+ наборы пунктов для openSortSheet — один источник для всех
вьюх. НОВОЕ: ARTIST_CMP + artistSortOptions для профилей
исполнителей (производные группы: count/albumCount вместо
trackIds.length).
============================================================ */
import { collator } from './helpers.js';
import { t } from './strings.js';
/* --- Карты компараторов (подписи объектов разные у вьюх) --- */
export const TRACK_CMP = {
title: (a, b) => collator.compare(a.title, b.title),
artist: (a, b) => collator.compare(a.artist || '', b.artist || '') || collator.compare(a.title, b.title),
album: (a, b) => collator.compare(a.album || '', b.album || '') || collator.compare(a.title, b.title),
duration: (a, b) => (a.duration || 0) - (b.duration || 0) || collator.compare(a.title, b.title),
added: (a, b) => (a.addedAt || 0) - (b.addedAt || 0) || collator.compare(a.title, b.title),
};
export const COLLECTION_CMP = {
name: (a, b) => collator.compare(a.name, b.name),
tracks: (a, b) => a.trackIds.length - b.trackIds.length || collator.compare(a.name, b.name),
created: (a, b) => (a.createdAt || 0) - (b.createdAt || 0) || collator.compare(a.name, b.name),
};
/* Профили исполнителей: производные группы (count уже посчитан). */
export const ARTIST_CMP = {
name: (a, b) => collator.compare(a.name, b.name),
tracks: (a, b) => (a.count || 0) - (b.count || 0) || collator.compare(a.name, b.name),
albums: (a, b) => (a.albumCount || 0) - (b.albumCount || 0) || collator.compare(a.name, b.name),
};
/* health operates on wrappers { tr, iss } */
export const HEALTH_CMP = {
issues: (a, b) => a.iss.length - b.iss.length || collator.compare(a.tr.title, b.tr.title),
title: (a, b) => collator.compare(a.tr.title || a.tr.name, b.tr.title || b.tr.name),
artist: (a, b) => collator.compare(a.tr.artist || '', b.tr.artist || '') || collator.compare(a.tr.title, b.tr.title),
};
/** Компаратор с направлением. fallbackKey — если ключ неизвестен. */
export function makeSort(cmpMap, key, dir, fallbackKey) {
const cmp = cmpMap[key] || cmpMap[fallbackKey];
const mul = dir === 'desc' ? -1 : 1;
return (a, b) => mul * cmp(a, b);
}
/* --- Наборы пунктов для openSortSheet (как в вьюхах) --- */
const TEXT_DIR = () => ({ asc: t('sort.text.asc'), desc: t('sort.text.desc') });
export function trackSortOptions() {
return [
{ key: 'title', label: t('library.sort.title'), icon: 'tag', defaultDir: 'asc', dirLabels: TEXT_DIR() },
{ key: 'artist', label: t('library.sort.artist'), icon: 'user', defaultDir: 'asc', dirLabels: TEXT_DIR() },
{ key: 'album', label: t('library.sort.album'), icon: 'disc', defaultDir: 'asc', dirLabels: TEXT_DIR() },
{ key: 'duration', label: t('library.sort.duration'), icon: 'clock', defaultDir: 'asc', dirLabels: { asc: t('sort.dur.asc'), desc: t('sort.dur.desc') } },
{ key: 'added', label: t('library.sort.added'), icon: 'sparkle', defaultDir: 'desc', dirLabels: { asc: t('sort.date.asc'), desc: t('sort.date.desc') } },
];
}
export function collectionSortOptions() {
return [
{ key: 'created', label: t('collections.sort.created'), icon: 'sparkle', defaultDir: 'desc', dirLabels: { asc: t('sort.date.asc'), desc: t('sort.date.desc') } },
{ key: 'name', label: t('collections.sort.name'), icon: 'tag', defaultDir: 'asc', dirLabels: TEXT_DIR() },
{ key: 'tracks', label: t('collections.sort.tracks'), icon: 'music', defaultDir: 'desc', dirLabels: { asc: t('sort.count.asc'), desc: t('sort.count.desc') } },
];
}
export function artistSortOptions() {
return [
{ key: 'tracks', label: t('collections.sort.tracks'), icon: 'music', defaultDir: 'desc', dirLabels: { asc: t('sort.count.asc'), desc: t('sort.count.desc') } },
{ key: 'name', label: t('collections.sort.name'), icon: 'tag', defaultDir: 'asc', dirLabels: TEXT_DIR() },
{ key: 'albums', label: t('artists.sort.albums'), icon: 'disc', defaultDir: 'desc', dirLabels: { asc: t('sort.count.asc'), desc: t('sort.count.desc') } },
];
}
export function healthSortOptions() {
return [
{ key: 'issues', label: t('health.sort.issues'), icon: 'alert', defaultDir: 'desc', dirLabels: { asc: t('sort.issues.asc'), desc: t('sort.issues.desc') } },
{ key: 'title', label: t('health.sort.title'), icon: 'tag', defaultDir: 'asc', dirLabels: TEXT_DIR() },
{ key: 'artist', label: t('health.sort.artist'), icon: 'user', defaultDir: 'asc', dirLabels: TEXT_DIR() },
];
}
export default { TRACK_CMP, COLLECTION_CMP, ARTIST_CMP, HEALTH_CMP, makeSort, trackSortOptions, collectionSortOptions, artistSortOptions, healthSortOptions };