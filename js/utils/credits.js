/* ============================================================
ONYX · Авторство как теги, а не строка.
Разбор legacy-строк ("A, B feat. C") в структуру, композиция
обратно для отображения/записи.
Рендер строки авторства: соавторы через запятую, фитующие —
через «Ft.» (цвет берётся из токенов темы).
УНИФИКАЦИЯ: индекс подсказок живёт ТОЛЬКО здесь
(buildLibraryIndex / suggestFromIndex / collabsFromIndex).
ФИКС «СЪЕДЕННАЯ СКОБКА В ФИТАХ»: parseArtistString вырезал
ВСЕ закрывающие скобки из хвоста — /.replace(/[\)\]]/g,' ')/.
Из-за этого «A feat. 重音テト (Kasane Teto)» превращалось в
«A feat. 重音テト (Kasane Teto» и в таком виде УЕЗЖАЛО В ФАЙЛ
при сохранении редактора. Теперь снимается РОВНО ОДНА скобка
и только если она закрывает обёртку маркера — «(feat. …)» /
«[feat. …]» / «{feat. …}». Скобки внутри имени неприкосновенны.
ФИКС «ЛОЖНЫЙ МАКЕР»: прежний /feat\.?|ft\.?|featuring/i искал
подстроку без границ слова и резал «Taylor Swift» на «Taylor Swi»
+ пустой фит (ft внутри Swift), «Kraftwerk» и т.п. Маркер теперь
обязан стоять в начале строки или после разделителя и иметь
границу слова; «ft.Имя» без пробела по-прежнему распознаётся.
Повторные маркеры в хвосте («A feat. B feat. C») собираются в
общий список фитов, а не склеиваются в одно имя.
САМО-ЛЕЧЕНИЕ: parseCredits отдаёт приоритет ЖИВОЙ строке artist
над сохранённым массивом artists/featured — библиотеки, разобранные
старым парсером, пересобирают имена корректно без миграции и без
повторного чтения тегов. ВАЖНО: если трек уже БЫЛ сохранён со
срезанной скобкой, символа нет в самом файле — такой тег нужно
поправить в редакторе вручную, парсер его не восстановит.
Прочие потребители (collectionService.artists, tagReader.creditsPatch,
editorView, trackCard) не меняются — правило разбора одно здесь.
============================================================ */
import { esc } from './helpers.js';
import { t } from './strings.js';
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
export function parseCredits(track) {
/* Живая строка artist — источник правды: сохранённый массив мог
быть разрезан старым парсером (скобка/плюс/ложный маркер). */
const raw = String(track?.artist || '').trim();
const parsed = raw ? parseArtistString(raw) : null;
const storedArtists = Array.isArray(track?.artists) && track.artists.length ? track.artists.slice() : [];
const storedFeatured = Array.isArray(track?.featured) && track.featured.length ? track.featured.slice() : [];
const artists = (parsed && parsed.artists.length) ? parsed.artists : storedArtists;
const featured = (parsed && parsed.featured.length) ? parsed.featured : storedFeatured;
const albums = Array.isArray(track?.albums) && track.albums.length ? track.albums.slice() : splitAlbums(track?.album);
return { artists: dedupeNames(artists), featured: dedupeNames(featured), albums: dedupeNames(albums) };
}
export function composeArtist(artists, featured) {
const a = dedupeNames(artists || []), f = dedupeNames(featured || []);
if (!a.length) return f.join(', ');
return a.join(', ') + (f.length ? ' feat. ' + f.join(', ') : '');
}
export function composeAlbums(albums) { return dedupeNames(albums || []).join(' / '); }
/* ---------- Строка авторства для UI ---------- */
export function creditsText(track, { album = false } = {}) {
const c = parseCredits(track);
let s = composeArtist(c.artists, c.featured) || t('library.unknownArtist');
if (album && c.albums.length) s += ' · ' + composeAlbums(c.albums);
return s;
}
/** Ключ профиля исполнителя: тот же, что у collectionService.artists(). */
export function artistKey(name) {
return String(name || '').replace(/\s+/g, ' ').trim().toLowerCase();
}
/**
* Дмитрий Маликов[,:] Пятерка [Ft.] Вова Солодков
* Запятая соавторов и «Ft.» окрашены акцентом темы.
* Инлайн-разметка — корректно обрезается многоточием.
* link:true — имена становятся кнопками [data-artist] для
* делегированного перехода в профиль исполнителя.
*/
export function creditsHtml(track, { album = false, link = false } = {}) {
const c = parseCredits(track);
const sep = '<span class="credit-sep">,</span> ';
const name = n => {
if (!link) return `<span class="credit-name">${esc(n)}</span>`;
return `<button type="button" class="credit-name credit-link" data-artist="${esc(artistKey(n))}">${esc(n)}</button>`;
};
const mains = c.artists.map(name).join(sep);
const feats = c.featured.map(name).join(sep);
let html;
if (mains && feats) html = mains + ' <span class="credit-ft">Ft.</span> ' + feats;
else if (mains) html = mains;
else if (feats) html = feats;
else html = `<span class="credit-name is-unknown">${esc(t('library.unknownArtist'))}</span>`;
if (album && c.albums.length) {
html += `<span class="credit-album"><span class="credit-dot">·</span>${esc(composeAlbums(c.albums))}</span>`;
}
return `<span class="credits">${html}</span>`;
}
/* ============================================================
Индекс подсказок редактора — ЕДИНСТВЕННАЯ реализация.
Структуры: Map key→{name,count}, cooc Map key→Map; порядок
сортировки count desc, затем localeCompare ru; контракт
подсказки {name, count, isNew}.
============================================================ */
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
export default {
splitNames, splitAlbums, parseArtistString, parseCredits, composeArtist, composeAlbums,
creditsHtml, creditsText, artistKey, buildLibraryIndex, suggestFromIndex, collabsFromIndex
};