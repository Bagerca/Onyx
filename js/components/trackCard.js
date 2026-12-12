/* ONYX · строители строк треков/очереди.
Строка авторства: соавторы через зелёную запятую, фиты — «Ft.»
Импортирует спектр-драйвер: он обязан загрузиться вместе с разметкой
индикатора, иначе полосы останутся статичными. */
import { icon } from '../utils/icons.js';
import { esc, fmtTime } from '../utils/helpers.js';
import { t } from '../utils/strings.js';
import { creditsHtml, creditsText } from '../utils/credits.js';
import spectrum from './spectrum.js';

export function coverHtml(track, url, cls = 'track-cover') {
return `<div class="${cls}" data-cover>${url ? `<img src="${url}" alt="" loading="lazy">` : icon('music')}</div>`;
}
export function eqHtml(playing) { return spectrum.eqMarkup(playing); }
export function trackRow(track, { url = null, current = false, playing = false } = {}) {
return `
<div class="track-row${current ? ' is-current' : ''}" data-id="${esc(track.id)}" role="button" tabindex="0" aria-label="${esc(track.title)}">
${coverHtml(track, url)}
<div class="track-meta">
<div class="track-title">${esc(track.title)}</div>
<div class="track-artist" title="${esc(creditsText(track, { album: true }))}">${creditsHtml(track, { album: true })}</div>
</div>
${current ? eqHtml(playing) : ''}
<span class="track-dur">${fmtTime(track.duration)}</span>
<button class="icon-btn track-more" data-more="${esc(track.id)}" aria-label="${esc(t('menu.details'))}">${icon('more')}</button>
</div>`;
}
export function queueRow(track, i, current) {
return `
<button class="queue-row${current ? ' is-current' : ''}" data-qid="${esc(track.id)}">
<span class="queue-num">${current ? '▸' : i + 1}</span>
<div class="queue-meta">
<div class="queue-title">${esc(track.title)}</div>
<div class="queue-artist" title="${esc(creditsText(track))}">${creditsHtml(track)}</div>
</div>
<span class="track-dur">${fmtTime(track.duration)}</span>
</button>`;
}