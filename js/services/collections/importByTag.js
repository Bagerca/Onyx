// js/services/collections/importByTag.js
/* ============================================================
ONYX · «Собрать по тегам» — импорт альбомов из библиотеки.
Выделено из services/collectionService.js.
Группировка по КАЖДОМУ тегу parseCredits (альбомы или авторы+фиты).
СУЩЕСТВУЮЩИЕ по имени коллекции ПОПОЛНЯЮТСЯ (union, порядок и
ручные добавления сохраняются); min применяется только к новым.
Запись батчем (db.collections.putMany + один store.setCollections),
а не по одной коллекции — как в исходном файле.
Возврат: { created, updated, added } — контракт для тоста импорта.
============================================================ */
import db from '../../utils/db.js';
import store from '../../store.js';
import { uid, collator } from '../../utils/helpers.js';
import { parseCredits } from '../../utils/credits.js';
import { list } from './crud.js';

export async function importByTag(field, min = 1) {
  const groups = new Map();
  let multi = 0;

  for (const tr of store.get().library.tracks) {
    const c = parseCredits(tr);
    const names = field === 'album' ? c.albums : [...c.artists, ...c.featured];
    if (names.length > 1) multi++;
    for (const raw of names) {
      const name = String(raw || '').replace(/\s+/g, ' ').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      let g = groups.get(key);
      if (!g) { g = { name, tracks: [] }; groups.set(key, g); }
      g.tracks.push(tr);
    }
  }

  const byName = new Map(list().map(c => [c.name.toLowerCase(), c]));
  const fresh = [], updated = [];
  let added = 0;

  for (const [key, g] of groups) {
    const exist = byName.get(key);
    if (exist) {
      const have = new Set(exist.trackIds);
      const add = g.tracks
        .filter(t => !have.has(t.id))
        .sort((a, b) => collator.compare(a.title, b.title))
        .map(t => t.id);
      if (add.length) {
        added += add.length;
        updated.push({ ...exist, trackIds: [...exist.trackIds, ...add], updatedAt: Date.now() });
      }
      continue;
    }
    if (g.tracks.length < min) continue;
    const col = {
      id: 'c' + uid(), name: g.name, description: '',
      trackIds: g.tracks.slice().sort((a, b) => collator.compare(a.title, b.title)).map(t => t.id),
      coverKey: null, createdAt: Date.now(), updatedAt: Date.now(),
    };
    byName.set(key, col);
    fresh.push(col);
  }

  if (updated.length) await db.collections.putMany(updated);
  if (fresh.length) await db.collections.putMany(fresh);
  if (updated.length || fresh.length) {
    const byId = new Map(updated.map(c => [c.id, c]));
    store.setCollections([...list().map(c => byId.get(c.id) || c), ...fresh]);
  }

  console.log(`[Collections] импорт по ${field}: тегов ${groups.size}, мультитег-треков ${multi}, создано ${fresh.length}, дополнено ${updated.length} (+${added} треков)`);
  return { created: fresh.length, updated: updated.length, added };
}

export default { importByTag };