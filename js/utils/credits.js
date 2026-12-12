/* ============================================================
ONYX · Авторство как теги, а не строка.
Разбор legacy-строк ("A, B feat. C") в структуру, композиция
обратно для отображения/записи, индексы авторов и альбомов
для автодополнения и подсказки коллабораций.
Рендер строки авторства: соавторы через зелёную запятую,
фитующие — через зелёное «Ft.»
============================================================ */
import { collator, esc } from './helpers.js';
import { t, plural } from './strings.js';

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

/**
 * Дмитрий Маликов[,:] Пятерка [Ft.] Вова Солодков
 * Запятая соавторов и «Ft.» окрашены акцентом темы.
 * Инлайн-разметка — корректно обрезается многоточием.
 */
export function creditsHtml(track, { album = false } = {}) {
const c = parseCredits(track);
const sep = '<span class="credit-sep">,</span> ';
const name = n => `<span class="credit-name">${esc(n)}</span>`;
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

/* Индекс по всей библиотеке: counts + кто с кем уже записан */
export function buildIndexes(tracks) {
const artists = new Map(), albums = new Map();
const rec = name => {
const key = name.toLowerCase();
if (!artists.has(key)) artists.set(key, { name, count: 0, mainCount: 0, featCount: 0, collabs: new Map() });
return artists.get(key);
};
for (const tr of tracks || []) {
const c = parseCredits(tr);
const mains = c.artists, feats = c.featured;
mains.forEach(n => { const r = rec(n); r.count++; r.mainCount++; });
feats.forEach(n => { const r = rec(n); r.count++; r.featCount++; });
const all = [...mains, ...feats];
for (const a of all) for (const b of all) {
if (a.toLowerCase() === b.toLowerCase()) continue;
const r = rec(a), k = b.toLowerCase();
const cur = r.collabs.get(k) || { name: b, count: 0 };
cur.count++; r.collabs.set(k, cur);
}
for (const al of c.albums) {
const k = al.toLowerCase();
const cur = albums.get(k) || { name: al, count: 0 };
cur.count++; albums.set(k, cur);
}
}
return { artists, albums };
}

function collabLine(r) {
const top = [...r.collabs.values()].sort((a, b) => b.count - a.count).slice(0, 3);
if (top.length) return t('editor.featWith', { names: top.map(x => x.name).join(', ') });
return r.featCount ? t('editor.asFeat') : t('editor.asMain');
}

export function suggestArtists(index, q, exclude = []) {
const ex = new Set(exclude.map(x => x.toLowerCase()));
const needle = String(q || '').trim().toLowerCase();
let recs = [...index.artists.values()].filter(r => !ex.has(r.name.toLowerCase()));
if (needle) recs = recs.filter(r => r.name.toLowerCase().includes(needle));
recs.sort((a, b) =>
(needle ? (b.name.toLowerCase().startsWith(needle) - a.name.toLowerCase().startsWith(needle)) : 0) ||
b.count - a.count || collator.compare(a.name, b.name));
return recs.slice(0, 6).map(r => ({
name: r.name,
meta: `${r.count} ${plural('tracks', r.count)}`,
sub: collabLine(r)
}));
}

export function suggestAlbums(index, q, exclude = []) {
const ex = new Set(exclude.map(x => x.toLowerCase()));
const needle = String(q || '').trim().toLowerCase();
let recs = [...index.albums.values()].filter(r => !ex.has(r.name.toLowerCase()));
if (needle) recs = recs.filter(r => r.name.toLowerCase().includes(needle));
recs.sort((a, b) =>
(needle ? (b.name.toLowerCase().startsWith(needle) - a.name.toLowerCase().startsWith(needle)) : 0) ||
b.count - a.count || collator.compare(a.name, b.name));
return recs.slice(0, 6).map(r => ({ name: r.name, meta: `${r.count} ${plural('tracks', r.count)}` }));
}

/* «Его фиты у других людей»: соавторы выбранных авторов */
export function collabsFor(index, names, exclude = []) {
const ex = new Set([...exclude, ...names].map(x => x.toLowerCase()));
const union = new Map();
for (const n of names) {
const r = index.artists.get(String(n).toLowerCase());
if (!r) continue;
for (const [k, v] of r.collabs) {
if (ex.has(k)) continue;
const cur = union.get(k) || { name: v.name, count: 0 };
cur.count += v.count; union.set(k, cur);
}
}
return [...union.values()].sort((a, b) => b.count - a.count || collator.compare(a.name, b.name)).slice(0, 8);
}

export default {
splitNames, splitAlbums, parseArtistString, parseCredits, composeArtist, composeAlbums,
creditsHtml, creditsText, buildIndexes, suggestArtists, suggestAlbums, collabsFor
};