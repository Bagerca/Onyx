// js/services/file/scan.js
/* ============================================================
ONYX · Файловый сервис · СКАН И РЕСКАН.
Выделено из services/fileService.js.
· indexEntries — ЧИСТАЯ индексация записей в треки (единый источник
  правила id/сохранения полей), используется и стримингом, и финалом;
· scan(picked) — финальная фиксация: Store + IndexedDB + очередь тегов;
· scanReport() — чем пожертвовал обход (skipped/ignored/collisions);
· rescan() — повторный обход ТЕКУЩЕГО источника.
ИЗМЕНЕНО (ФИКС «выбор папки на 1500 треков выглядит как зависание»).
ДИАГНОЗ: на телефоне почти всё время занимал walkSaf — сотни
последовательных IPC-вызовов listFiles. store.setScan при этом не
звался ВООБЩЕ: он был внутри scan(), который начинается только
после полного обхода. Интерфейс не получал ни статуса, ни счётчика,
ни треков — пустая библиотека без признаков работы на минуту.
РЕШЕНИЕ — ТРИ ЧАСТИ:
1) СТАТУС СРАЗУ. pickAndScan поднимает status='walking' в момент,
   когда пикер вернул источник (хук onSource), то есть до обхода.
2) СТРИМИНГ. Обход отдаёт найденные записи пачками (onEntries);
   createStream индексирует их тем же indexEntries и публикует в
   Store не чаще STREAM_MS. Библиотека наполняется на глазах.
   Промежуточные публикации НЕ трогают IndexedDB — только финал.
3) БАЗОВЫЙ СНИМОК. indexEntries всегда получает baseTracks —
   библиотеку ДО начала обхода. Без этого стриминг затёр бы уже
   прочитанные теги freshly-созданными пустышками, и повторный скан
   потерял бы названия/обложки. Сохранение полей (unchanged) теперь
   считается от исходного снимка, а не от собственных публикаций.
Параллельный обход каталогов — в safFs.js (WALK_CONCURRENCY).
ПРАВИЛА id НЕ МЕНЯЛИСЬ: hashId(kind:path), коллизии DJB2 разводятся
солёным id; tagsOk добирает прерванное чтение; ext из MIME важнее.
============================================================ */
import { S, CAP, STREAM_MS } from './state.js';
import { markRestored } from './access.js';
import { pickFolder, nativePickFiles } from './pick.js';
import { walkHandle } from './webFs.js';
import { walkSaf } from './safFs.js';
import db from '../../utils/db.js';
import store from '../../store.js';
import { hashId, baseName, extOf } from '../../utils/helpers.js';
import { toast } from '../../components/modal.js';
import { t } from '../../utils/strings.js';

/**
 * Индексация записей обхода в треки. ЕДИНОЕ правило для стриминга
 * и финальной фиксации — раньше оно жило только внутри scan().
 * @param {Array} entries записи обхода
 * @param {'web'|'native'} kind
 * @param {Array} oldTracks библиотека ДО обхода (сохранение полей)
 */
export function indexEntries(entries, kind, oldTracks) {
  const old = new Map((oldTracks || []).map(tr => [tr.id, tr]));
  const claimed = new Map();
  const collisions = [];
  const idFor = path => {
    const base = hashId(kind + ':' + path);
    const owner = claimed.get(base);
    if (owner === undefined || owner === path) { claimed.set(base, path); return base; }
    let id = hashId(kind + ':' + path + ':alt');
    let n = 2;
    while (claimed.has(id) && claimed.get(id) !== path) { id = hashId(kind + ':' + path + ':alt' + n); n++; }
    claimed.set(id, path);
    collisions.push({ path, base, id });
    return id;
  };
  const tracks = [], fresh = [];
  let requeued = 0;
  for (const e of entries) {
    const file = e.file, size = file ? file.size : e.size, mtime = file ? file.lastModified : e.mtime;
    const id = idFor(e.path), prev = old.get(id);
    const unchanged = prev && prev.size === size && prev.mtime === mtime;
    const needsTags = !prev || !prev.tagsOk;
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
  return { tracks, fresh, requeued, collisions };
}

/**
 * Стриминг найденного в Store во время обхода.
 * Промежуточные публикации НЕ пишут IndexedDB и НЕ стартуют теги.
 */
function createStream(baseTracks) {
  const acc = [];
  const src = { kind: 'native', name: '' };
  let timer = 0, last = 0, stopped = false;

  const publish = () => {
    if (stopped || !acc.length) return;
    try {
      const { tracks } = indexEntries(acc, src.kind, baseTracks);
      store.setTracks(tracks, { kind: src.kind, name: src.name });
      store.setScan({ status: 'walking', total: 0, done: 0, found: acc.length, error: null });
    } catch (e) {
      console.warn('[FS] стриминг индекса:', e && e.message);
    }
  };
  const schedule = () => {
    if (stopped) return;
    const now = performance.now();
    if (now - last >= STREAM_MS) { last = now; publish(); return; }
    if (timer) return;
    timer = setTimeout(() => { timer = 0; last = performance.now(); publish(); }, STREAM_MS);
  };

  return {
    hooks: {
      onSource: s => {
        src.kind = s.kind; src.name = s.name;
        store.setScan({ status: 'walking', total: 0, done: 0, found: 0, error: null });
        console.log('[FS] обход папки начат:', s.name, '(' + s.kind + ')');
      },
      onWalk: st => {
        if (stopped) return;
        store.setScan({ status: 'walking', found: st.found });
      },
      onEntries: batch => {
        for (const e of (batch || [])) acc.push(e);
        schedule();
      },
    },
    stop() { stopped = true; if (timer) { clearTimeout(timer); timer = 0; } },
    get count() { return acc.length; },
  };
}

/** Финальная фиксация: Store + IndexedDB + очередь чтения тегов. */
export async function scan(picked, opts = {}) {
  const { entries, name, kind } = picked;
  markRestored();
  if (!entries.length) {
    store.setScan({ status: 'idle', total: 0, done: 0, found: 0 });
    toast(t('toast.scanEmpty'), 'warning');
    return 0;
  }
  if (entries.length >= CAP) toast(t('toast.scanCap'), 'warning');
  store.setScan({ status: 'scanning', total: entries.length, done: 0, found: entries.length, error: null });

  /* Базовый снимок — библиотека ДО обхода: стриминг не должен
     затереть уже прочитанные теги собственными публикациями. */
  const base = opts.baseTracks || store.get().library.tracks;
  const { tracks, fresh, requeued, collisions } = indexEntries(entries, kind, base);
  S.scanCollisions = collisions;
  for (const c of collisions) console.warn('[FS] коллизия id трека, выдан солёный:', c.path, c.base, '→', c.id);

  store.setTracks(tracks, { kind, name });
  await db.tracks.clear();
  await db.tracks.putMany(tracks);
  await db.kv.set('source', { kind, name });
  store.setScan({ status: 'idle', done: entries.length, total: entries.length, found: entries.length });

  if (requeued) console.log('[FS] рескан добирает теги у непрочитанных треков:', requeued);
  if (S.scanSkipped.length) {
    console.warn('[FS] ВНИМАНИЕ: при обходе пропущено файлов:', S.scanSkipped.length, S.scanSkipped);
    toast(t('toast.scanSkipped', { n: S.scanSkipped.length }), 'warning', 7000);
  }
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
    walk: { ...S.walk },
  };
}

/** Выбор папки + скан одним действием (кнопки UI). */
export async function pickAndScan() {
  const baseTracks = store.get().library.tracks;
  const stream = createStream(baseTracks);
  try {
    const picked = await pickFolder(stream.hooks);
    stream.stop();
    if (!picked) { store.setScan({ status: 'idle', total: 0, done: 0, found: 0 }); return; }
    const n = await scan(picked, { baseTracks });
    if (n) toast(t('toast.folderPicked', { name: picked.name, n }), 'success');
  } catch (e) {
    stream.stop();
    console.error('[FS] pickAndScan', e);
    if (e && e.code === 'nativeMissing') toast(t('toast.nativeMissing'), 'warning');
    else store.setScan({ status: 'error', error: String(e && e.message || e) });
  }
}

/** Повторный обход текущего источника; при отказе — новый выбор. */
export async function rescan() {
  const source = store.get().library.source;
  if (!source) return pickAndScan();
  const baseTracks = store.get().library.tracks;
  const stream = createStream(baseTracks);

  if (source.kind === 'web' && S.dirHandle) {
    try {
      let perm = await S.dirHandle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') perm = await S.dirHandle.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') { stream.stop(); toast(t('player.needRescan'), 'warning'); return; }
      stream.hooks.onSource({ kind: 'web', name: S.dirHandle.name });
      const entries = await walkHandle(S.dirHandle, stream.hooks);
      stream.stop();
      S.webFiles = new Map(entries.map(e => [e.path, e.file]));
      markRestored(); S.needsRescan = false;
      const n = await scan({ entries, name: S.dirHandle.name, kind: 'web' }, { baseTracks });
      if (n) toast(t('toast.folderPicked', { name: S.dirHandle.name, n }), 'success');
      return;
    } catch (e) { stream.stop(); console.warn('[FS] rescan', e); }
  }

  if (source.kind === 'native' && S.safTree) {
    try {
      stream.hooks.onSource({ kind: 'native', name: source.name });
      const entries = await walkSaf(S.safTree, stream.hooks);
      stream.stop();
      const n = await scan({ entries, name: source.name, kind: 'native' }, { baseTracks });
      if (n) toast(t('toast.folderPicked', { name: source.name, n }), 'success');
      return;
    } catch (e) { stream.stop(); console.warn('[FS] SAF rescan', e); }
  }

  if (source.kind === 'native' && !S.safTree) {
    try {
      const picked = await nativePickFiles();
      stream.stop();
      const n = await scan(picked, { baseTracks });
      if (n) toast(t('toast.folderPicked', { name: picked.name, n }), 'success');
      return;
    } catch (e) {
      stream.stop();
      console.warn('[FS] files rescan', e);
      if (e && e.code === 'nativeMissing') { toast(t('toast.nativeMissing'), 'warning'); return; }
    }
  }

  stream.stop();
  return pickAndScan();
}

export default { indexEntries, scan, scanReport, pickAndScan, rescan };