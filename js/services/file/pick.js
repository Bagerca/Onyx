// js/services/file/pick.js
/* ============================================================
ONYX · Файловый сервис · ВЫБОР ИСТОЧНИКА (четыре пикера).
Выделено из services/fileService.js без изменения поведения.
· nativePickFolder — SAF openDocumentTree, персист дерева в kv,
  сразу обход walkSaf (права уже выданы системным пикером);
· nativePickFiles — FilePicker (одиночные файлы, без дерева) +
  persistPermissions на каждый URI;
· web showDirectoryPicker — readwrite-хэндл, персист в kv, обход
  walkHandle; AbortError = честная отмена (null);
· inputPick — fallback без FS Access: снимки File живут только
  до перезагрузки, dirHandle нет → сайдкары писать некуда.
КЛАССИФИКАЦИЯ ДВУХПУТЕВАЯ: helpers.isAudio по нормализованному
имени, иначе добор по MIME (audioExtFromMime).
НОВОЕ: ХУКИ ЖИВОГО ОБХОДА.
pickFolder(hooks) пробрасывает onWalk/onEntries в обходчик и
дополнительно зовёт hooks.onSource({kind, name}) СРАЗУ после
того, как источник получен — ДО обхода. Именно этого не хватало:
прежде статус скана появлялся только в scan(), то есть после
полного обхода, и на телефоне выбор папки выглядел зависанием.
Теперь интерфейс узнаёт о начале работы в тот же кадр, когда
системный пикер закрылся.
Контракт обратно совместим: pickFolder() без аргументов работает
как раньше (хуки опциональны, все вызовы обёрнуты в try/catch).
============================================================ */
import { S, IMAGE_CAP } from './state.js';
import { markRestored } from './access.js';
import { walkHandle } from './webFs.js';
import { walkSaf } from './safFs.js';
import db from '../../utils/db.js';
import { isAudio, isImage, audioExtFromMime, isNative, capPlugin } from '../../utils/helpers.js';

/** Безопасный вызов хука: ошибка потребителя не роняет пикер. */
function fire(hooks, name, payload) {
  const fn = hooks && hooks[name];
  if (typeof fn !== 'function') return;
  try { fn(payload); }
  catch (e) { console.warn('[FS] hook ' + name, e && e.message); }
}

/** Fallback браузера без File System Access (webkitdirectory). */
function inputPick(hooks) {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file'; input.multiple = true; input.setAttribute('webkitdirectory', ''); input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener('change', () => {
      const all = Array.from(input.files || []);
      const files = [];
      let byMime = 0;
      S.webImages = new Map();
      for (const f of all) {
        const mimeExt = audioExtFromMime(f.type);
        if (isAudio(f.name)) { files.push({ path: f.webkitRelativePath || f.name, file: f }); continue; }
        if (mimeExt) {
          files.push({ path: f.webkitRelativePath || f.name, file: f, ext: mimeExt });
          byMime++;
          console.log('[FS] input аудио опознано по MIME:', f.name, '→', f.type, mimeExt);
          continue;
        }
        if ((isImage(f.name) || /^image\//i.test(f.type || '')) && S.webImages.size < IMAGE_CAP) {
          S.webImages.set(f.webkitRelativePath || f.name, f);
        }
      }
      const first = input.files && input.files[0];
      const name = first && first.webkitRelativePath ? first.webkitRelativePath.split('/')[0] : 'Music';
      S.scanSkipped = [];
      S.scanIgnored = [];
      S.scanByMime = byMime;
      input.remove();
      fire(hooks, 'onSource', { kind: 'web', name });
      fire(hooks, 'onEntries', files);
      resolve({ entries: files, name, kind: 'web' });
    }, { once: true });
    input.addEventListener('cancel', () => { input.remove(); resolve(null); }, { once: true });
    input.click();
  });
}

/**
 * Одиночные файлы через FilePicker (дерева нет).
 * Экспортируется для scan.rescan в режиме «выбранные файлы».
 */
export async function nativePickFiles() {
  const FilePicker = capPlugin('FilePicker');
  if (!FilePicker) { const e = new Error('nativeMissing'); e.code = 'nativeMissing'; throw e; }
  const res = await FilePicker.pickFiles({ types: ['audio/*'], multiple: true, readData: false });
  const entries = [];
  let byMime = 0;
  for (const f of (res.files || [])) {
    const mimeExt = audioExtFromMime(f.mimeType || f.mime);
    if (!isAudio(f.name) && !mimeExt) continue;
    const e = {
      path: f.path || f.uri || f.name, name: f.name, size: f.size || 0,
      mtime: f.modifiedAt || f.mtime || 0, uri: f.path || f.uri, native: true
    };
    if (!isAudio(f.name) && mimeExt) { e.ext = mimeExt; byMime++; }
    entries.push(e);
  }
  S.scanByMime = byMime;
  const SS = capPlugin('ScopedStorage');
  if (SS && typeof SS.persistPermissions === 'function' && entries.length) {
    try { await SS.persistPermissions({ uris: entries.map(e => e.uri) }); }
    catch (e) { console.warn('[FS] persistPermissions', e && e.message); }
  }
  console.log(`[FS] FilePicker: выбрано ${entries.length} (по MIME ${byMime})`);
  return { entries, name: 'Выбранные файлы', kind: 'native' };
}

async function nativePickFolder(hooks) {
  const SS = capPlugin('ScopedStorage');
  if (!SS || typeof SS.openDocumentTree !== 'function') {
    console.error('[FS] ScopedStorage недоступен — выбор папки невозможен');
    const e = new Error('ScopedStorage plugin missing'); e.code = 'nativeMissing'; throw e;
  }
  let res;
  try { res = await SS.openDocumentTree(); }
  catch (e) {
    if (String(e && e.message).includes('cancelled')) return null;
    throw e;
  }
  const uri = res && (res.uri || res.treeUri);
  if (!uri) return null;
  S.safTree = uri;
  try { await db.kv.set('safTree', uri); } catch (e) { console.warn('[FS] safTree persist', e); }
  const name = (res && res.name) || 'Music';
  /* Источник получен — интерфейс обязан показать работу НЕМЕДЛЕННО,
     дальше идёт долгий обход каталогов. */
  fire(hooks, 'onSource', { kind: 'native', name });
  const entries = await walkSaf(uri, hooks);
  return { entries, name, kind: 'native' };
}

/**
 * Единая точка выбора источника (APK → SAF, браузер → FS Access → input).
 * @param {{onSource?:Function, onWalk?:Function, onEntries?:Function}} hooks
 */
export async function pickFolder(hooks = {}) {
  if (isNative()) return nativePickFolder(hooks);
  if (window.showDirectoryPicker) {
    try {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      S.dirHandle = handle;
      try { await db.kv.set('dirHandle', handle); } catch (e) { console.warn('[FS] handle persist', e); }
      fire(hooks, 'onSource', { kind: 'web', name: handle.name });
      const entries = await walkHandle(handle, hooks);
      S.webFiles = new Map(entries.map(e => [e.path, e.file]));
      markRestored(); S.needsRescan = false;
      return { entries, name: handle.name, kind: 'web' };
    } catch (e) {
      if (e && e.name === 'AbortError') return null;
      console.warn('[FS] fallback', e);
    }
  }
  const picked = await inputPick(hooks); if (!picked) return null;
  S.webFiles = new Map(picked.entries.map(e => [e.path, e.file]));
  markRestored(); S.needsRescan = false;
  return picked;
}

export default { pickFolder, nativePickFiles };