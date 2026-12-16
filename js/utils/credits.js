/* ============================================================
ONYX · Авторство как теги, а не строка.
Разбор legacy-строк ("A, B feat. C") в структуру, композиция
обратно для отображения/записи.
Рендер строки авторства: соавторы через зелёную запятую,
фитующие — через зелёное «Ft.»
УНИФИКАЦИЯ: индекс подсказок теперь живёт ТОЛЬКО здесь.
· мёртвые buildIndexes/suggestArtists/suggestAlbums/collabsFor
(никто не звал) удалены;
· живая реализация из editorView (buildIndex/suggestFrom/collabs)
перенесена сюда дословно: buildLibraryIndex / suggestFromIndex /
collabsFromIndex. editorView подключится в партии C;
· views/editor/suggestions.js удалён как третий дубль.
НОВОЕ: creditsHtml(track, { link:true }) — имена авторов и
фитующих рендерятся кнопками [data-artist] (ключ = нормализованное
имя, тот же, что у collectionService.artists()). Потребитель
делегированием открывает профиль исполнителя. Без link разметка
байт-в-байт прежняя — остальные экраны не затронуты.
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
/* Имена через запятую / & / + / x — но не трогаем части имён */
export function splitNames(str) {
return dedupeNames(String(str || '').split(/\s*(?:,|;|&|\+|\bx\b)\s*/i));
}
/* Альбомы через " / " или ";" — "AC/DC" без пробелов не режем */
export function splitAlbums(str) {
return dedupeNames(String(str || '').split(/\s+\/\s+|;/));
}
export function parseArtistString(str) {
const s = String(str || '').trim();
if (!s) return { artists: [], featured: [] };
const m = s.match(/(?:feat\.?|ft\.?|featuring)\s*/i);
if (!m) return { artists: splitNames(s), featured: [] };
const before = s.slice(0, m.index).replace(/[\(\[\s,]+$/g, '');
const after = s.slice(m.index + m[0].length).replace(/[\)\]]/g, ' ').trim();
return { artists: splitNames(before), featured: splitNames(after) };
}
export function parseCredits(track) {
const artists = Array.isArray(track?.artists) && track.artists.length ? track.artists.slice() : parseArtistString(track?.artist).artists;
const featured = Array.isArray(track?.featured) && track.featured.length ? track.featured.slice() : parseArtistString(track?.artist).featured;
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
Дословный перенос живой логики editorView: те же структуры
(Map key→{name,count}, cooc Map key→Map), тот же порядок
сортировки (count desc, затем localeCompare ru) и контракт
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