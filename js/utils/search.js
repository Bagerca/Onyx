// js/utils/search.js
/* ============================================================
ONYX · Единый поиск: скоринг-лестница (первое совпадение =
лучший счёт) + простой includes-фильтр. Раньше скоринг дублировал
libraryView.findMatches и collectionsView.findCols, а includes-
фильтр — ещё и healthView. Правила вынесены в реестры.
НОВОЕ: ARTIST_RULES — профили исполнителей ищутся и по именам
участников объединённой группы (names), не только по отображаемому.
============================================================ */
import { collator } from './helpers.js';

/* Лестницы правил: индекс правила = счёт (меньше = лучше). */
export const TRACK_RULES = [
  { get: tr => tr.title, mode: 'startsWith' },
  { get: tr => tr.artist, mode: 'startsWith' },
  { get: tr => tr.title, mode: 'includes' },
  { get: tr => tr.artist, mode: 'includes' },
  { get: tr => tr.album, mode: 'includes' },
];

export const COLLECTION_RULES = [
  { get: c => c.name, mode: 'startsWith' },
  { get: c => c.name, mode: 'includes' },
  { get: c => c.description, mode: 'includes' },
];

/* Профили: отображаемое имя → алиасы объединённой группы → описание. */
export const ARTIST_RULES = [
  { get: a => a.name, mode: 'startsWith' },
  { get: a => a.name, mode: 'includes' },
  { get: a => (a.names || []).join(' '), mode: 'includes' },
  { get: a => a.description, mode: 'includes' },
];

/**
 * Топ-N + общее число совпадений.
 * compare — тай-брейк при равном счёте (по умолчанию collator по title/name).
 */
export function rankSearch(items, q, rules, { limit = 5, compare = null } = {}) {
  const needle = String(q || '').trim().toLowerCase();
  if (!needle) return { list: [], total: 0 };
  const tie = compare || ((a, b) => collator.compare(a.title || a.name || '', b.title || b.name || ''));
  const scored = []; let total = 0;
  for (const it of (items || [])) {
    let score = -1;
    for (let i = 0; i < rules.length; i++) {
      const val = String(rules[i].get(it) || '').toLowerCase();
      const hit = rules[i].mode === 'startsWith' ? val.startsWith(needle) : val.includes(needle);
      if (hit) { score = i; break; }
    }
    if (score >= 0) { total++; scored.push({ it, score }); }
  }
  scored.sort((a, b) => a.score - b.score || tie(a.it, b.it));
  return { list: scored.slice(0, limit).map(x => x.it), total };
}

/** Простой фильтр «все поля содержат запрос» (пустой запрос = всё). */
export function matchesQuery(q, ...parts) {
  const needle = String(q || '').trim().toLowerCase();
  if (!needle) return true;
  return parts.join(' ').toLowerCase().includes(needle);
}

export default { TRACK_RULES, COLLECTION_RULES, ARTIST_RULES, rankSearch, matchesQuery };