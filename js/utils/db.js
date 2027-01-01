// js/utils/db.js
/* ============================================================
ONYX · IndexedDB v4.
ОПТИМИЗАЦИЯ: LRU-эвикция амортизирована — проверка раз в 40
записей, а не count()+курсор на каждую запись обложки.
ФИКС: у стора covers НЕ БЫЛО delete — coverCache.deleteCover()
падал с «db.covers.delete is not a function», и «удаление
обложки» врало: файл чистый, а SD+HI блобы оставались в базе
навсегда. Добавлены delete/deleteMany (+ delMany одной
транзакцией), delete у profiles/loudness для точечной
инвалидации, deleteMany у tracks.
ИЗМЕНЕНО (ФИКС «вечный сплэш на втором запуске»):
· tx() получил onabort → reject. Abort транзакции без error
раньше оставлял Promise навечно pending — тихое зависание записи.
· evictByTs: та же защита onabort у курсорной транзакции.
· init(): onblocked → warn. Таймаута open НАМЕРЕННО нет: агрессивный
fallback в память показал бы пустую библиотеку и потерял бы записи.

ИЗМЕНЕНО (УРОВЕНЬ D — КЭШ УРОВНЕЙ НЕ ВЫТЕСНЯЕТ БИБЛИОТЕКУ):
потолок loudness поднят 600 → 6000. Запись уровня — это ЧИСЛА
(lufs/peak/algo/mtime ≈ сотня байт), а не блоб: 6000 записей ≈ 0.6 МБ.
Прежние 600 означали, что массовый анализ библиотеки на 1500+ треков
сам себя вытеснял (эвикция каждые 40 записей): покрытие упиралось в
600, а вытесненные треки переизмерялись whole-file декодом заново —
батарея и время впустую. Потолок теперь выше CAP обхода (5000).
profiles остаётся 600: там огибающие, а не числа.
============================================================ */
const NAME = 'onyx', VER = 4;
let db = null;
const mem = { tracks: new Map(), covers: new Map(), kv: new Map(), demo: new Map(), collections: new Map(), profiles: new Map(), loudness: new Map() };
const putCounters = { covers: 0, profiles: 0, loudness: 0 };
const EVICT_EVERY = 40;
/* Уровни громкости — числа, а не блобы: держим всю библиотеку. */
const LOUDNESS_CAP = 6000;

function req(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }

function tx(store, mode, fn) {
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => res(out && out.result !== undefined ? out.result : undefined);
    t.onerror = () => rej(t.error);
    /* Abort без error раньше оставлял Promise навечно pending. */
    t.onabort = () => rej(t.error || new Error('tx aborted: ' + store));
  });
}

export async function init() {
  try {
    db = await new Promise((res, rej) => {
      const r = indexedDB.open(NAME, VER);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('tracks')) d.createObjectStore('tracks', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('covers')) { const s = d.createObjectStore('covers', { keyPath: 'key' }); s.createIndex('ts', 'ts'); }
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv', { keyPath: 'k' });
        if (!d.objectStoreNames.contains('demo')) d.createObjectStore('demo', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('collections')) d.createObjectStore('collections', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('profiles')) { const s = d.createObjectStore('profiles', { keyPath: 'id' }); s.createIndex('ts', 'ts'); }
        if (!d.objectStoreNames.contains('loudness')) { const s = d.createObjectStore('loudness', { keyPath: 'id' }); s.createIndex('ts', 'ts'); }
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.onblocked = () => console.warn('[DB] IndexedDB заблокирована другим соединением (onblocked) — жду освобождения');
    });
    console.log('[DB] IndexedDB готова (v4)');
  } catch (e) { db = null; console.warn('[DB] IndexedDB недоступна, fallback в память', e); }
}

async function getAll(store) {
  if (!db) return [...mem[store].values()];
  try { return await req(db.transaction(store).objectStore(store).getAll()); } catch (e) { console.warn('[DB] getAll', store, e); return []; }
}

async function get(store, key) {
  if (!db) return mem[store].get(key);
  try { return await req(db.transaction(store).objectStore(store).get(key)); } catch (e) { console.warn('[DB] get', store, e); return undefined; }
}

async function putMany(store, items) {
  if (!items || !items.length) return;
  if (!db) { items.forEach(i => mem[store].set(i.id ?? i.key ?? i.k, i)); return; }
  try { await tx(store, 'readwrite', s => { items.forEach(i => s.put(i)); }); } catch (e) { console.warn('[DB] putMany', store, e); }
}

async function put(store, item) { return putMany(store, [item]); }

async function del(store, key) {
  if (!db) { mem[store].delete(key); return; }
  try { await tx(store, 'readwrite', s => s.delete(key)); } catch (e) { console.warn('[DB] delete', store, e); }
}

/** Удаление пачки ключей одной транзакцией (SD + HI + фоны). */
async function delMany(store, keys) {
  const list = (keys || []).filter(k => k != null && k !== '');
  if (!list.length) return 0;
  if (!db) { list.forEach(k => mem[store].delete(k)); return list.length; }
  try {
    await tx(store, 'readwrite', s => { list.forEach(k => s.delete(k)); });
    return list.length;
  } catch (e) {
    console.warn('[DB] deleteMany', store, e);
    return 0;
  }
}

async function clear(store) {
  if (!db) { mem[store].clear(); return; }
  putCounters[store] = 0;
  try { await tx(store, 'readwrite', s => s.clear()); } catch (e) { console.warn('[DB] clear', store, e); }
}

async function count(store) {
  if (!db) return mem[store].size;
  try { return await req(db.transaction(store).objectStore(store).count()); } catch { return 0; }
}

async function evictByTs(store, max) {
  if (!db) return;
  try {
    const n = await count(store);
    if (n <= max) return;
    await new Promise((res, rej) => {
      const t = db.transaction(store, 'readwrite');
      let toDelete = n - max;
      t.objectStore(store).index('ts').openCursor().onsuccess = e => {
        const c = e.target.result;
        if (c && toDelete > 0) { c.delete(); toDelete--; c.continue(); }
      };
      t.oncomplete = res;
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('evict aborted: ' + store));
    });
    console.log(`[DB] evict ${store}: удалено ${n - max}`);
  } catch (e) { console.warn('[DB] evict', store, e); }
}

/* Амортизированная проверка: не на каждую запись. */
function maybeEvict(store, max) {
  putCounters[store] = (putCounters[store] || 0) + 1;
  if (putCounters[store] < EVICT_EVERY) return;
  putCounters[store] = 0;
  evictByTs(store, max).catch(() => {});
}

export const tracks = {
  getAll: () => getAll('tracks'),
  putMany: i => putMany('tracks', i),
  delete: id => del('tracks', id),
  deleteMany: ids => delMany('tracks', ids),
  clear: () => clear('tracks'),
  count: () => count('tracks')
};

export const covers = {
  get: key => get('covers', key),
  put: async (key, blob) => { await put('covers', { key, blob, ts: Date.now() }); maybeEvict('covers', 900); },
  delete: key => del('covers', key),
  deleteMany: keys => delMany('covers', keys),
  clear: () => clear('covers'), count: () => count('covers'),
  evict: (max = 900) => evictByTs('covers', max)
};

export const kv = { get: async k => (await get('kv', k))?.v, set: (k, v) => put('kv', { k, v }) };
export const demo = { get: id => get('demo', id), put: (id, blob) => put('demo', { id, blob }), clear: () => clear('demo') };

export const collections = {
  getAll: () => getAll('collections'), put: c => put('collections', c), putMany: c => putMany('collections', c),
  delete: id => del('collections', id), clear: () => clear('collections'), count: () => count('collections')
};

export const profiles = {
  get: id => get('profiles', id),
  put: async p => { await put('profiles', { ...p, ts: Date.now() }); maybeEvict('profiles', 600); },
  delete: id => del('profiles', id),
  clear: () => clear('profiles'), count: () => count('profiles'),
  evict: (max = 600) => evictByTs('profiles', max)
};

export const loudness = {
  get: id => get('loudness', id),
  getAll: () => getAll('loudness'),
  put: async r => { await put('loudness', { ...r, ts: Date.now() }); maybeEvict('loudness', LOUDNESS_CAP); },
  putMany: async rows => {
    const list = (rows || []).filter(Boolean);
    if (!list.length) return;
    const ts = Date.now();
    await putMany('loudness', list.map(r => ({ ...r, ts })));
    maybeEvict('loudness', LOUDNESS_CAP);
  },
  delete: id => del('loudness', id),
  clear: () => clear('loudness'), count: () => count('loudness'),
  evict: (max = LOUDNESS_CAP) => evictByTs('loudness', max)
};

export async function stats() { return { tracks: await count('tracks'), covers: await count('covers'), collections: await count('collections') }; }

export default { init, tracks, covers, kv, demo, collections, profiles, loudness, stats };