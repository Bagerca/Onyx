// js/views/trimmer/waveSource.js
/* ============================================================
ONYX · Источник и волна триммера.
Выделено из trimmerView: playableUrl + createWaveform + строгая
очистка (revoke objectURL, destroy волны). load() переиспользуется
ПОСЛЕ перезаписи оригинала — старый blob-URL отзывается, волна
пересобирается под новую длительность.
Токен гасит устаревшие загрузки (быстрый повторный load / уход
с экрана). Отказ чтения показывает waveFail и честный тост
needRescan, а не пустой блок.
============================================================ */
import fileService from '../../services/fileService.js';
import { createWaveform } from '../../components/waveform.js';
import { readCssVar } from '../../utils/loader.js';
import { esc } from '../../utils/helpers.js';
import { toast } from '../../components/modal.js';
import { t } from '../../utils/strings.js';

export function createWaveSource({ container, getTrack, onReady = () => {}, onRegion = () => {} }) {
let wave = null, url = null, duration = 0;
let alive = true, token = 0;

function dropWave() {
if (wave) { try { wave.destroy(); } catch (_) { /* noop */ } wave = null; }
}
function dropUrl() {
if (url && url.startsWith('blob:')) { try { URL.revokeObjectURL(url); } catch (_) { /* noop */ } }
url = null;
}

async function load() {
const mine = ++token;
dropWave();
dropUrl();
duration = 0;
container.innerHTML = `<div class="empty-text">${esc(t('common.loading'))}</div>`;
const track = getTrack();
if (!track) return;
try {
const next = await fileService.playableUrl(track);
if (!alive || mine !== token) {
if (next && next.startsWith('blob:')) { try { URL.revokeObjectURL(next); } catch (_) { /* noop */ } }
return;
}
url = next;
const h = parseInt(readCssVar('--wave-h', '150'), 10) || 150;
const w = await createWaveform(container, url, {
start: 0, end: 0, height: h,
onReady: d => {
if (!alive || mine !== token) return;
duration = d || 0;
try { onReady(duration); } catch (e) { console.warn('[TrimWave] onReady', e && e.message); }
},
onRegion: r => {
if (!alive || mine !== token) return;
try { onRegion(r); } catch (e) { console.warn('[TrimWave] onRegion', e && e.message); }
},
});
if (!alive || mine !== token) { try { w.destroy(); } catch (_) { /* noop */ } return; }
wave = w;
if (!duration) {
duration = wave.duration || 0;
try { onReady(duration); } catch (e) { console.warn('[TrimWave] onReady', e && e.message); }
}
console.log('[TrimWave] волна готова:', track.name, duration.toFixed(2), 'с (' + wave.engine + ')');
} catch (e) {
console.error('[TrimWave] загрузка не удалась', e);
if (!alive || mine !== token) return;
if (e && e.code === 'needRescan') toast(t('player.needRescan'), 'warning');
container.innerHTML = `<div class="empty-text">${esc(t('trimmer.waveFail'))}</div>`;
try { onReady(0); } catch (_) { /* noop */ }
}
}

return {
load,
get url() { return url; },
get duration() { return duration; },
setRegion(s, e) { if (wave) { try { wave.setRegion(s, e); } catch (_) { /* noop */ } } },
destroy() {
alive = false;
token++;
dropWave();
dropUrl();
},
};
}

export default { createWaveSource };