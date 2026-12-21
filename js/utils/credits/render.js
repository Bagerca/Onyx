// js/utils/credits/render.js
/* ============================================================
ONYX · Строка авторства для UI.
Выделено из utils/credits.js (партия E). Здесь ТОЛЬКО отображение:
соавторы через запятую, фитующие через «Ft.», альбомный суффикс.
Разметка и классы прежние ДОСЛОВНО (.credits/.credit-name/
.credit-sep/.credit-ft/.credit-album/.credit-dot/.is-unknown) —
css/components/list.css и player-info.css не меняются.
link:true — имена становятся кнопками [data-artist] для
делегированного перехода в профиль исполнителя.
Правило разбора одно и живёт в parse.js — здесь оно не дублируется.
============================================================ */
import { esc } from '../helpers.js';
import { t } from '../strings.js';
import { parseCredits, composeArtist, composeAlbums, artistKey } from './parse.js';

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

export default { creditsText, creditsHtml };