// js/utils/trackHealth.js
/* ============================================================
ONYX · Единая модель «здоровья» трека.
Один источник правды для healthView и настроек — счётчики
больше не разъедутся. Жанр не считается проблемой.
ИЗМЕНЕНО: ГОД больше не считается проблемой (убран из FIELDS,
FIELD_ICON и issuesOf) — чипы/бейджи/счётчик пересобираются сами.
============================================================ */
export const FIELDS = ['title', 'artist', 'album', 'cover'];
export const FIELD_ICON = { title: 'tag', artist: 'user', album: 'disc', cover: 'music' };
export function issuesOf(tr) {
const out = [];
if (!tr) return out;
if (!tr.title || !tr.title.trim()) out.push('title');
if (!tr.artist || !tr.artist.trim()) out.push('artist');
if (!tr.album || !tr.album.trim()) out.push('album');
if (!tr.coverKey) out.push('cover');
return out;
}
export function issuesCount(tracks) {
let n = 0;
for (const tr of tracks || []) if (issuesOf(tr).length) n++;
return n;
}
export default { FIELDS, FIELD_ICON, issuesOf, issuesCount };