/* ============================================================
ONYX · Единая модель «здоровья» трека.
Один источник правды для healthView и настроек — счётчики
больше не разъедутся. Жанр не считается проблемой.
============================================================ */
export const FIELDS = ['title', 'artist', 'album', 'cover', 'year'];
export const FIELD_ICON = { title: 'tag', artist: 'user', album: 'disc', cover: 'music', year: 'clock' };

export function issuesOf(tr) {
  const out = [];
  if (!tr) return out;
  if (!tr.title || !tr.title.trim()) out.push('title');
  if (!tr.artist || !tr.artist.trim()) out.push('artist');
  if (!tr.album || !tr.album.trim()) out.push('album');
  if (!tr.coverKey) out.push('cover');
  if (!tr.year || !String(tr.year).trim()) out.push('year');
  return out;
}

export function issuesCount(tracks) {
  let n = 0;
  for (const tr of tracks || []) if (issuesOf(tr).length) n++;
  return n;
}

export default { FIELDS, FIELD_ICON, issuesOf, issuesCount };