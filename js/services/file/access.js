// js/services/file/access.js
/* ============================================================
ONYX · Файловый сервис · ДОСТУП К ПАПКЕ (восстановление и гонка).
Выделено из services/fileService.js без изменения поведения.
Здесь целиком живёт гонка restore/ready — разносить её по модулям
нельзя, иначе устаревший обход перетрёт свежий:
· init() читает персистентные dirHandle/safTree из db.kv;
· markRestored() bump'ает S.restoreGen — обход, стартовавший до
  нового выбора папки, видит несовпадение gen и НЕ пишет снимки;
· doRestore(gen) — web: queryPermission → двухфазный walkHandle →
  снимок webFiles; native: одна проба listFiles (без рекурсии);
· restoreWeb() дедуплицирует параллельные восстановления;
· ready() ждёт восстановление с таймаутом RESTORE_TIMEOUT_MS и
  всегда возвращает управление (чтение не блокируется навечно).
ИНВАРИАНТ: всё состояние — только через S (state.js). Локальных
`let dirHandle` в подмодулях быть не должно: рассинхрон с пикерами
и сканом сломает «папка недоступна».
============================================================ */
import { S, RESTORE_TIMEOUT_MS } from './state.js';
import { walkHandle } from './webFs.js';
import db from '../../utils/db.js';
import store from '../../store.js';
import { capPlugin } from '../../utils/helpers.js';

/** Чтение персистентных хэндлов. Идемпотентно. */
export async function init() {
  try { S.dirHandle = (await db.kv.get('dirHandle')) || null; } catch (e) { console.warn('[FS] dirHandle', e); }
  try { S.safTree = (await db.kv.get('safTree')) || null; } catch (e) { console.warn('[FS] safTree', e); }
  S.inited = true;
}

async function ensureInit() { if (!S.inited) await init(); }

/**
 * Папка выбрана/перечитана: гасим устаревшие обходы.
 * Зовётся пикерами и сканом (markRestored — внутренний контракт
 * подмодулей, наружу через фасад не экспортируется).
 */
export function markRestored() {
  S.restoreGen++;
  S.restoreDone = true;
  S.restoring = Promise.resolve(true);
}

async function doRestore(gen) {
  await ensureInit();
  const source = store.get().library.source;
  if (!source) return true;
  if (source.kind === 'web') {
    if (!S.dirHandle) { S.needsRescan = true; return false; }
    let perm = await S.dirHandle.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') perm = await S.dirHandle.queryPermission({ mode: 'read' });
    if (perm !== 'granted') {
      S.needsRescan = true;
      console.warn('[FS] нет прав на папку — нужен рескан');
      return false;
    }
    const entries = await walkHandle(S.dirHandle);
    if (gen !== S.restoreGen) { console.log('[FS] обход устарел — папка уже перечитана'); return true; }
    S.webFiles = new Map(entries.map(e => [e.path, e.file]));
    S.needsRescan = false;
    console.log(`[FS] web-доступ восстановлен: ${S.webFiles.size} аудио, ${S.webImages.size} картинок`);
    return true;
  }
  if (source.kind === 'native' && S.safTree) {
    try {
      const SS = capPlugin('ScopedStorage');
      if (SS && typeof SS.listFiles === 'function') {
        await SS.listFiles({ uri: S.safTree });
        console.log('[FS] SAF-дерево доступно:', source.name);
        return true;
      }
      S.needsRescan = true;
      return false;
    } catch (e) {
      console.warn('[FS] SAF restore', e && e.message);
      S.needsRescan = true;
      return false;
    }
  }
  return true;
}

/** Дедуп параллельных восстановлений доступа. */
export function restoreWeb() {
  if (S.restoring) return S.restoring;
  const gen = S.restoreGen;
  S.restoring = doRestore(gen)
    .catch(e => { console.warn('[FS] restoreWeb:', e && e.message); S.needsRescan = true; return false; })
    .then(ok => { S.restoreDone = true; return ok !== false; });
  return S.restoring;
}

/**
 * Дождаться восстановления доступа (с таймаутом).
 * Никогда не бросает: отказ = чтение получит needRescan выше.
 */
export async function ready() {
  if (S.restoreDone) return true;
  const job = restoreWeb();
  if (!S.waitLogged) {
    S.waitLogged = true;
    console.log('[FS] чтение ждёт восстановления доступа к папке…');
  }
  let timer = 0;
  try {
    await Promise.race([
      job,
      new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('restoreTimeout')), RESTORE_TIMEOUT_MS); }),
    ]);
  } catch (e) {
    console.warn('[FS] доступ не восстановлен вовремя:', e && e.message);
  } finally {
    clearTimeout(timer);
    S.waitLogged = false;
  }
  return S.restoreDone;
}

export function isNeedsRescan() { return S.needsRescan; }

export default { init, markRestored, restoreWeb, ready, isNeedsRescan };