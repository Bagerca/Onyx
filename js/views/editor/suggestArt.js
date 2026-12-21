// js/views/editor/suggestArt.js
/* ============================================================
ONYX · Арт для подсказок редактора (авторы / альбомы).
Выделено из editorView.js: индекс «альбом → трек-носитель
обложки» и два резолвера жили в одном замыкании с черновиком,
превью и сохранением.
Правила прежние, ДОСЛОВНО:
· индекс пересобирается только при смене ССЫЛКИ library.tracks
  (батч тегов меняет её точечно — лишней работы нет);
· носитель альбома — первый трек с coverKey, иначе первый;
· URL альбома кэшируется по lowercase-имени, включая «арта нет»
  (null), чтобы не дёргать конвейер на каждое открытие меню;
· артист — файл-аватар из папки музыки (artistAvatarService).
invalidate() сбрасывает кэш URL после сохранения: обложка
альбома могла обновиться, имя носителя — тоже.
URL принадлежат сервисам — модуль их НЕ ревокает.
ИЗМЕНЕНО: АВАТАР ВТОРОГО НИКА ОБЪЕДИНЁННОГО ПРОФИЛЯ.
artistCover резолвил имя СТРОГО («файл с этим именем»), поэтому
у участника merge-группы без своей картинки чип и подсказка
оставались пустыми, хотя у профиля арт есть. Теперь резолв идёт
с {linked:true}: своего файла нет → сервис берёт аватар участника
той же группы (порядок имён совпадает с героем профиля, поэтому
чип показывает ровно тот же арт, что и страница исполнителя).
Альбомы не затронуты. Новый незнакомый ник по-прежнему без арта.
Контракт: createSuggestArt() → { albumCover, artistCover, invalidate }.
============================================================ */
import store from '../../store.js';
import { parseCredits } from '../../utils/credits.js';
import tagService from '../../services/tagService.js';
import artistAvatarService from '../../services/artistAvatarService.js';

export function createSuggestArt() {
  let builtFor = null;
  const albumArt = new Map();       // lowercase альбом → трек-носитель
  const albumUrlCache = new Map();  // lowercase альбом → url | null

  function ensureIndex() {
    const tracks = store.get().library.tracks;
    if (builtFor === tracks) return;
    builtFor = tracks;
    albumArt.clear();
    albumUrlCache.clear();
    for (const tr of tracks) {
      let c;
      try { c = parseCredits(tr); } catch (_) { continue; }
      for (const a of (c.albums || [])) {
        const k = String(a || '').toLowerCase();
        if (!k) continue;
        const cur = albumArt.get(k);
        if (!cur || (!cur.coverKey && tr.coverKey)) albumArt.set(k, tr);
      }
    }
  }

  /** Обложка альбома: первый трек-носитель (приоритет — с coverKey). */
  async function albumCover(item) {
    ensureIndex();
    const k = String((item && item.name) || '').toLowerCase();
    if (!k) return null;
    if (albumUrlCache.has(k)) return albumUrlCache.get(k);
    const tr = albumArt.get(k);
    let url = null;
    if (tr) {
      try { url = (await tagService.coverUrl(tr)) || (await tagService.ensureCover(tr)); }
      catch (e) { console.warn('[Editor] обложка альбома', item.name, e && e.message); }
    }
    albumUrlCache.set(k, url || null);
    return url || null;
  }

  /** Аватар автора: свой файл, иначе аватар участника объединённой группы. */
  async function artistCover(item) {
    try { return await artistAvatarService.avatarUrl(item && item.name, { linked: true }); }
    catch (e) {
      console.warn('[Editor] аватар артиста', item && item.name, e && e.message);
      return null;
    }
  }

  return {
    albumCover,
    artistCover,
    /** После записи тегов: обложки альбомов могли обновиться. */
    invalidate() { albumUrlCache.clear(); },
  };
}

export default { createSuggestArt };