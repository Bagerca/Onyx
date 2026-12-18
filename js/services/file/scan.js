// js/services/file/scan.js
/* ============================================================
ONYX · Файловый сервис · СКАН И РЕСКАН.
Выделено из services/fileService.js без изменения поведения.
· scan(picked) — построение индекса треков: id = hashId(kind:path),
  коллизии DJB2 разводятся солёным id (иначе Store/IndexedDB
  затирали один из треков), неизменённые файлы сохраняют поля;
· tagsOk: трек пропускается только если файл не изменился И теги
  уже прочитаны — прерванное чтение добирается ресканом;
· ext: MIME-путь важнее имени (имя может быть нечитаемым);
· scanReport() — чем пожертвовал обход (skipped/ignored/collisions/
  byMime), читается из S, пишут webFs/safFs/inputPick;
· rescan() — повторный обход ТЕКУЩЕГО источника (web-права →
  requestPermission, SAF-дерево, FilePicker без дерева).
ВАЖНО (риск переезда): динамический импорт очереди тегов теперь
'../tagService.js' — модуль лежит на уровень глубже. Промах был бы
ТИХИМ (try/catch наверху): теги просто перестали бы читаться.
============================================================ */
import { S, CAP } from './state.js';
import { markRestored } from './access.js';
import { pickFolder, nativePickFiles } from './pick.js';
import { walkHandle } from './webFs.js';
import { walkSaf } from './safFs.js';
import db from '../../utils/db.js';
import store from '../../store.js';
import { hashId, baseName, extOf } from '../../utils/helpers.js';
import { toast } from '../../components/modal.js';
import { t } from '../../utils/strings.js';

/** Индексация выбранных записей + запуск очереди чтения тегов. */
export async function scan(picked) {
  const { entries, name, kind } = picked;
  markRestored();
  if (!entries.length) { toast(t('toast.scanEmpty'), 'warning'); return 0; }
  if (entries.length >= CAP) toast(t('toast.scanCap'), 'warning');
  store.setScan({ status: 'scanning', total: entries.length, done: 0, error: null });
  const old = new Map(store.get().library.tracks.map(tr => [tr.id, tr]));
  const tracks = [], fresh = [];
  /* Коллизии DJB2: разные пути не имеют права схлопнуться в один id. */
  const claimed = new Map();
  S.scanCollisions = [];
  const idFor = path => {
    const base = hashId(kind + ':' + path);
    const owner = claimed.get(base);
    if (owner === undefined || owner === path) { claimed.set(base, path); return base; }
    let id = hashId(kind + ':' + path + ':alt');
    let n = 2;
    while (claimed.has(id) && claimed.get(id) !== path) { id = hashId(kind + ':' + path + ':alt' + n); n++; }
    claimed.set(id, path);
    S.scanCollisions.push({ path, base, id });
    console.warn('[FS] коллизия id трека, выдан солёный:', path, base, '→', id);
    return id;
  };
  let requeued = 0;
  for (const e of entries) {
    const file = e.file, size = file ? file.size : e.size, mtime = file ? file.lastModified : e.mtime;
    const id = idFor(e.path), prev = old.get(id);
    const unchanged = prev && prev.size === size && prev.mtime === mtime;
    /* Теги могли быть не дочитаны (очередь прервана/упала) — добираем. */
    const needsTags = !prev || !prev.tagsOk;
    /* ext: MIME-путь важнее имени (имя может быть нечитаемым). */
    const ext = e.ext || extOf(e.name || (file && file.name) || e.path);
    const track = unchanged ? { ...prev, uri: e.uri || prev.uri, ext: prev.ext || ext } : {
      id, path: e.path, name: file ? file.name : e.name, ext, size, mtime, source: kind,
      title: baseName(file ? file.name : e.name), artist: '', album: '', year: '', genre: '', duration: 0,
      coverKey: null, addedAt: Date.now(), uri: e.uri || null, tagsOk: false
    };
    tracks.push(track);
    if (!unchanged || needsTags) {
      fresh.push(track);
      if (unchanged && needsTags) requeued++;
    }
  }
  store.setTracks(tracks, { kind, name });
  await db.tracks.clear(); await db.tracks.putMany(tracks); await db.kv.set('source', { kind, name });
  store.setScan({ status: 'idle', done: entries.length });
  if (requeued) console.log('[FS] рескан добирает теги у непрочитанных треков:', requeued);
  if (S.scanSkipped.length) {
    console.warn('[FS] ВНИМАНИЕ: при обходе пропущено файлов:', S.scanSkipped.length, S.scanSkipped);
    toast(t('toast.scanSkipped', { n: S.scanSkipped.length }), 'warning', 7000);
  }
  /* Путь на уровень вверх: модуль переехал в services/file/. */
  if (fresh.length) { const ts = await import('../tagService.js'); ts.startQueue(fresh); }
  return tracks.length;
}

/** Чем пожертвовал последний обход/скан (диагностика «файла нет»). */
export function scanReport() {
  return {
    skipped: S.scanSkipped.slice(),
    ignored: S.scanIgnored.slice(),
    collisions: S.scanCollisions.slice(),
    byMime: S.scanByMime,
    audio: S.webFiles.size,
    images: S.webImages.size,
  };
}

/** Выбор папки + скан одним действием (кнопки UI). */
export async function pickAndScan() {
  try {
    const picked = await pickFolder(); if (!picked) return;
    const n = await scan(picked);
    if (n) toast(t('toast.folderPicked', { name: picked.name, n }), 'success');
  } catch (e) {
    console.error('[FS] pickAndScan', e);
    if (e && e.code === 'nativeMissing') toast(t('toast.nativeMissing'), 'warning');
    else store.setScan({ status: 'error', error: String(e && e.message || e) });
  }
}

/** Повторный обход текущего источника; при отказе — новый выбор. */
export async function rescan() {
  const source = store.get().library.source;
  if (!source) return pickAndScan();
  if (source.kind === 'web' && S.dirHandle) {
    try {
      let perm = await S.dirHandle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') perm = await S.dirHandle.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') { toast(t('player.needRescan'), 'warning'); return; }
      const entries = await walkHandle(S.dirHandle);
      S.webFiles = new Map(entries.map(e => [e.path, e.file]));
      markRestored(); S.needsRescan = false;
      const n = await scan({ entries, name: S.dirHandle.name, kind: 'web' });
      if (n) toast(t('toast.folderPicked', { name: S.dirHandle.name, n }), 'success');
      return;
    } catch (e) { console.warn('[FS] rescan', e); }
  }
  if (source.kind === 'native' && S.safTree) {
    try {
      const entries = await walkSaf(S.safTree);
      const n = await scan({ entries, name: source.name, kind: 'native' });
      if (n) toast(t('toast.folderPicked', { name: source.name, n }), 'success');
      return;
    } catch (e) { console.warn('[FS] SAF rescan', e); }
  }
  if (source.kind === 'native' && !S.safTree) {
    try {
      const picked = await nativePickFiles();
      const n = await scan(picked);
      if (n) toast(t('toast.folderPicked', { name: picked.name, n }), 'success');
      return;
    } catch (e) {
      console.warn('[FS] files rescan', e);
      if (e && e.code === 'nativeMissing') { toast(t('toast.nativeMissing'), 'warning'); return; }
    }
  }
  return pickAndScan();
}

export default { scan, scanReport, pickAndScan, rescan };