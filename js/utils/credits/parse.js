// js/utils/credits/parse.js
/* ============================================================
ONYX · Авторство как теги: разбор и композиция (чистый модуль).
Выделено из utils/credits.js (рефакторинг, партия E): файл держал
парсинг, рендер строки для UI и индекс подсказок редактора.
Здесь ТОЛЬКО правила разбора — ничего не импортирует.
ФИКС «СЪЕДЕННАЯ СКОБКА В ФИТАХ» (перенесён дословно):
parseArtistString вырезал ВСЕ закрывающие скобки из хвоста, из-за
чего «A feat. 重音テト (Kasane Teto)» уезжало в файл обрезанным.
Теперь снимается РОВНО ОДНА скобка и только если она закрывает
обёртку маркера — «(feat. …)» / «[feat. …]» / «{feat. …}».
ФИКС «ЛОЖНЫЙ МАКЕР» (перенесён дословно): маркер обязан стоять
в начале строки или после разделителя и иметь границу слова —
«Taylor Swift» больше не режется на «Taylor Swi» + пустой фит.
САМО-ЛЕЧЕНИЕ: parseCredits отдаёт приоритет ЖИВОЙ строке artist
над сохранённым массивом artists/featured — библиотеки, разобранные
старым парсером, пересобираются без миграции и без чтения тегов.
ИЗМЕНЕНО (партия U2): parseCredits мемоизируется WeakMap по
ССЫЛКЕ объекта трека. Store иммутабелен (патч = новый объект),
поэтому кэш инвалидируется сам, а GC собирает записи ушедших
треков. Результат и массивы заморожены (Object.freeze): потребители
(read/render/index/artistIndex/importByTag/suggestArt/trackFileName)
только читают — мутаций нет, freeze защищает кэш от отравления.
Выигрыш: creditsHtml на каждый рендер строки и artists() на каждый
батч тегов больше не парсят строку заново для неизменённых треков.
Потребители: render.js, index.js и фасад credits.js.
============================================================ */
function dedupeNames(list) {
  const seen = new Set(), out = [];
  for (const raw of list) {
    const name = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key); out.push(name);
  }
  return out;
}
/* Имена через запятую / ; / & / + / x — но «+» перед цифрой это
часть ника («Aiobahn +81», «+81»), а не разделитель соавторов. */
export function splitNames(str) {
  return dedupeNames(String(str || '').split(/\s*(?:,|;|&|\+(?!\d)|\bx\b)\s*/i));
}
/* Альбомы через " / " или ";" — "AC/DC" без пробелов не режем */
export function splitAlbums(str) {
  return dedupeNames(String(str || '').split(/\s+\/\s+|;/));
}
/* Маркер фитов: начало строки ИЛИ разделитель перед ним, граница
слова после, необязательная точка и пробелы. Группа 1 — разделитель
(по нему понимаем, есть ли скобка-обёртка, которую надо закрыть). */
const FEAT_RE = /(^|[\s(\[{,;|])(?:featuring|feat|ft)\b\.?\s*/i;
const WRAP_CLOSE = { '(': ')', '[': ']', '{': '}' };
export function parseArtistString(str) {
  const s = String(str || '').trim();
  if (!s) return { artists: [], featured: [] };
  const m = FEAT_RE.exec(s);
  if (!m) return { artists: splitNames(s), featured: [] };
  const delim = m[1] || '';
  const head = s.slice(0, m.index);
  let tail = s.slice(m.index + m[0].length).trim();
  /* Снимаем ТОЛЬКО закрывающую скобку-обёртку «(feat. …)».
  Скобки внутри имени («重音テト (Kasane Teto)») не трогаем. */
  const close = WRAP_CLOSE[delim];
  if (close && tail.endsWith(close)) tail = tail.slice(0, -1).trim();
  /* Повторные маркеры в хвосте — тоже фиты (хвост строго короче). */
  const rest = tail ? parseArtistString(tail) : { artists: [], featured: [] };
  return {
    artists: splitNames(head),
    featured: dedupeNames([...rest.artists, ...rest.featured]),
  };
}
/* Мемо по идентичности объекта: новый объект трека = новый разбор. */
const creditsCache = new WeakMap();
export function parseCredits(track) {
  if (track && typeof track === 'object') {
    const hit = creditsCache.get(track);
    if (hit) return hit;
  }
  /* Живая строка artist — источник правды: сохранённый массив мог
  быть разрезан старым парсером (скобка/плюс/ложный маркер). */
  const raw = String(track?.artist || '').trim();
  const parsed = raw ? parseArtistString(raw) : null;
  const storedArtists = Array.isArray(track?.artists) && track.artists.length ? track.artists.slice() : [];
  const storedFeatured = Array.isArray(track?.featured) && track.featured.length ? track.featured.slice() : [];
  const artists = (parsed && parsed.artists.length) ? parsed.artists : storedArtists;
  const featured = (parsed && parsed.featured.length) ? parsed.featured : storedFeatured;
  const albums = Array.isArray(track?.albums) && track.albums.length ? track.albums.slice() : splitAlbums(track?.album);
  const out = Object.freeze({
    artists: Object.freeze(dedupeNames(artists)),
    featured: Object.freeze(dedupeNames(featured)),
    albums: Object.freeze(dedupeNames(albums)),
  });
  if (track && typeof track === 'object') creditsCache.set(track, out);
  return out;
}
export function composeArtist(artists, featured) {
  const a = dedupeNames(artists || []), f = dedupeNames(featured || []);
  if (!a.length) return f.join(', ');
  return a.join(', ') + (f.length ? ' feat. ' + f.join(', ') : '');
}
export function composeAlbums(albums) { return dedupeNames(albums || []).join(' / '); }
/** Ключ профиля исполнителя: тот же, что у collectionService.artists(). */
export function artistKey(name) {
  return String(name || '').replace(/\s+/g, ' ').trim().toLowerCase();
}
export default {
  splitNames, splitAlbums, parseArtistString, parseCredits,
  composeArtist, composeAlbums, artistKey,
};