// js/utils/credits/index.js
/* ============================================================
ONYX · Индекс подсказок редактора — ЕДИНСТВЕННАЯ реализация.
Выделено из utils/credits.js (партия E): индекс не имеет отношения
ни к разбору строк, ни к их отображению, и пересобирается по своей
сигнатуре (ссылка library.tracks).
Структуры прежние: Map key→{name,count}, cooc Map key→Map;
порядок сортировки count desc, затем localeCompare ru; контракт
подсказки {name, count, isNew}.
Правило разбора одно — parse.js (обратных импортов фасада нет).
Потребители: editorView (buildLibraryIndex), editor/creditsFields
(suggestFromIndex, collabsFromIndex).
============================================================ */
import { parseCredits } from './parse.js';

/** Индекс библиотеки: авторы, альбомы, кто с кем уже записан. */
export function buildLibraryIndex(tracks) {
  const artists = new Map();
  const albums = new Map();
  const cooc = new Map();
  const bump = (map, name) => {
    const key = String(name || '').toLowerCase();
    if (!key) return null;
    const cur = map.get(key) || { name, count: 0 };
    cur.count++; map.set(key, cur);
    return key;
  };
  for (const tr of (tracks || [])) {
    let c; try { c = parseCredits(tr); } catch (_) { continue; }
    const mains = c.artists || [], feats = c.featured || [];
    const all = [...mains, ...feats];
    for (const n of all) bump(artists, n);
    for (const n of (c.albums || [])) bump(albums, n);
    const keys = all.map(n => String(n || '').toLowerCase()).filter(Boolean);
    for (const a of keys) {
      let m = cooc.get(a); if (!m) { m = new Map(); cooc.set(a, m); }
      for (const b of keys) if (b !== a) m.set(b, (m.get(b) || 0) + 1);
    }
  }
  console.log('[Credits] индекс подсказок: авторов', artists.size, ', альбомов', albums.size);
  return { artists, albums, cooc };
}

/** Подсказки из индексной Map: исключая выбранные + «новый тег». */
export function suggestFromIndex(map, q, used, limit = 8) {
  const low = String(q || '').toLowerCase();
  const usedSet = new Set((used || []).map(v => String(v || '').toLowerCase()));
  const out = [];
  const sorted = [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru'));
  for (const it of sorted) {
    if (usedSet.has(it.name.toLowerCase())) continue;
    if (low && !it.name.toLowerCase().includes(low)) continue;
    out.push({ name: it.name, count: it.count, isNew: false });
    if (out.length >= limit) break;
  }
  if (q && !out.some(it => it.name.toLowerCase() === low) && !usedSet.has(low)) {
    out.unshift({ name: q, count: 0, isNew: true });
  }
  return out.slice(0, limit + 1);
}

/** Соавторы, уже встречавшиеся рядом с выбранными авторами. */
export function collabsFromIndex(index, artists, featured, limit = 6) {
  const used = new Set([...artists, ...featured].map(v => String(v || '').toLowerCase()));
  const union = new Map();
  for (const raw of artists) {
    const m = index.cooc.get(String(raw || '').toLowerCase());
    if (!m) continue;
    for (const [k, n] of m) if (!used.has(k)) union.set(k, (union.get(k) || 0) + n);
  }
  const names = new Map();
  for (const it of index.artists.values()) names.set(it.name.toLowerCase(), it.name);
  return [...union.entries()]
    .map(([k, count]) => ({ name: names.get(k) || k, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru'))
    .slice(0, limit);
}

export default { buildLibraryIndex, suggestFromIndex, collabsFromIndex };