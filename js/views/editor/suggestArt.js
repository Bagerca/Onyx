// js/views/editor/suggestArt.js
/* ============================================================
ONYX · Арт для подсказок редактора (авторы / альбомы).
Индекс «альбом → трек-носитель обложки» и два резолвера.
Правила:
· индекс пересобирается только при смене ССЫЛКИ library.tracks;
· носитель альбома — первый трек с coverKey, иначе первый;
· артист — файл-аватар из папки музыки (artistAvatarService).
URL принадлежат сервисам — модуль их НЕ ревокает.
ИЗМЕНЕНО (ФИКС «в выпадающем списке иногда не прогружаются
аватарки альбомов»). albumUrlCache кэшировал null НАВСЕГДА:
если обложка альбома ещё не извлечена (очередь скана читает теги,
coverKey пуст, файл временно недоступен), первый же запрос
запоминал «арта нет» — и аватар не появлялся до перезахода на
экран, даже когда обложка уже легла в кэш.
Теперь запись хранит { url, at }: положительный результат живёт
до invalidate()/смены состава библиотеки, отрицательный протухает
через ALBUM_NEGATIVE_TTL и перезапрашивается. Повтор ограничен
ALBUM_MAX_TRIES, чтобы альбом без обложки не дёргал конвейер на
каждое открытие меню.
Дополнительно: ensureCover зовётся только если у носителя НЕТ
coverKey либо чтение кэша не дало URL — лишний проход по файлу
для уже известного ключа не делается.
Аватары авторов не кэшируются здесь вовсе: artistAvatarService
сам держит LRU и не запоминает отсутствие файла, поэтому повтор
после догрузки индекса картинок отдаёт арт без инвалидации.
Контракт: createSuggestArt() → { albumCover, artistCover, invalidate }.
============================================================ */
import store from '../../store.js';
import { parseCredits } from '../../utils/credits.js';
import tagService from '../../services/tagService.js';
import artistAvatarService from '../../services/artistAvatarService.js';

const ALBUM_NEGATIVE_TTL = 4000;
const ALBUM_MAX_TRIES = 4;

export function createSuggestArt() {
  let builtFor = null;
  const albumArt = new Map();       // lowercase альбом → трек-носитель
  const albumUrlCache = new Map();  // lowercase альбом → { url|null, at, tries }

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

  /** undefined = можно перезапросить; null = свежий негатив/лимит. */
  function readAlbumCache(k) {
    const hit = albumUrlCache.get(k);
    if (!hit) return undefined;
    if (hit.url) return hit.url;
    if (hit.tries >= ALBUM_MAX_TRIES) return null;
    if (Date.now() - hit.at < ALBUM_NEGATIVE_TTL) return null;
    return undefined;
  }

  function rememberAlbum(k, url) {
    const prev = albumUrlCache.get(k);
    const tries = url ? 0 : ((prev && prev.tries) || 0) + 1;
    albumUrlCache.set(k, { url: url || null, at: Date.now(), tries });
  }

  /** Обложка альбома: первый трек-носитель (приоритет — с coverKey). */
  async function albumCover(item) {
    ensureIndex();
    const name = (item && item.name) || '';
    const k = String(name).toLowerCase();
    if (!k) return null;
    const cached = readAlbumCache(k);
    if (cached !== undefined) return cached;
    const tr = albumArt.get(k);
    let url = null;
    if (tr) {
      try {
        url = await tagService.coverUrl(tr);
        if (!url) url = await tagService.ensureCover(tr);
      } catch (e) {
        console.warn('[Editor] обложка альбома', name, e && e.message);
      }
    }
    /* Состав мог смениться пока читали — индекс пересобран, результат
       всё равно кладём по имени (носитель для альбома не критичен). */
    rememberAlbum(k, url);
    if (!url) console.log('[Editor] обложка альбома пока не готова, повтор позже:', name);
    return url || null;
  }

  /** Аватар автора: файл с именем артиста в папке музыки. */
  async function artistCover(item) {
    const name = item && item.name;
    if (!name) return null;
    try { return await artistAvatarService.avatarUrl(name); }
    catch (e) {
      console.warn('[Editor] аватар артиста', name, e && e.message);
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