/* ============================================================
ONYX · Настройки. Плотность интерфейса (авто/просторно/компактно),
библиотека, настройка треков, оформление, язык, звук, хранилище.
Счётчик проблем синхронизирован с health: жанр не требуется.
Заголовок экрана убран — контекст даёт активная вкладка навигации,
контент начинается сразу с карточек.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import db from '../utils/db.js';
import player from '../components/player.js';
import fileService from '../services/fileService.js';
import tagService from '../services/tagService.js';
import { THEMES, DENSITIES, applyTheme, applyDensity } from '../themes.js';
import { icon } from '../utils/icons.js';
import { $, $$, esc } from '../utils/helpers.js';
import { t, setLocale, localeList, fmtNum, plural } from '../utils/strings.js';
import { toast, confirmDialog } from '../components/modal.js';
function toggleRow(name, desc, checked, onChange) {
const row = document.createElement('div');
row.className = 'set-row';
row.innerHTML = `<div class="set-row-main"><div class="set-row-name">${esc(name)}</div>${desc ? `<div class="set-row-desc">${esc(desc)}</div>` : ''}</div>
<button class="toggle" role="switch" aria-checked="${checked}" aria-label="${esc(name)}"></button>`;
const btn = row.querySelector('.toggle');
btn.addEventListener('click', () => {
const next = btn.getAttribute('aria-checked') !== 'true';
btn.setAttribute('aria-checked', String(next));
onChange(next);
});
return row;
}
function issuesCount(tracks) {
let n = 0;
for (const tr of tracks) if (!tr.title || !tr.artist || !tr.album || !tr.coverKey || !tr.year) n++;
return n;
}
const DENSITY_ICON = { auto: 'system', comfortable: 'grid', compact: 'queue' };
export function mount(outlet) {
const s = () => store.get().settings;
const view = document.createElement('section');
view.className = 'view';
view.innerHTML = `
<div class="view-scroll" style="padding-top:var(--space-3)">
<div class="card">
<div class="card-title">${esc(t('settings.library'))}</div>
<div class="set-row">
<div class="set-row-main"><div class="set-row-name">${esc(t('settings.source'))}</div><div class="set-row-desc" data-source></div></div>
<b class="mono" data-lib-count></b>
</div>
<div class="set-actions">
<button class="btn btn-s btn-primary" data-pick>${icon('folderPlus')}<span>${esc(t('settings.pickFolder'))}</span></button>
<button class="btn btn-s" data-rescan>${icon('refresh')}<span>${esc(t('settings.rescan'))}</span></button>
</div>
</div>
<div class="card">
<div class="card-title">${esc(t('health.title'))}</div>
<div class="set-row">
<div class="set-row-main"><div class="set-row-name">${esc(t('settings.tracksHealth'))}</div><div class="set-row-desc">${esc(t('settings.tracksHealthDesc'))}</div></div>
<b class="mono health-pill" data-health-count></b>
</div>
<div class="set-actions"><button class="btn btn-s btn-primary" data-health>${icon('check')}<span>${esc(t('settings.openHealth'))}</span></button></div>
</div>
<div class="card">
<div class="card-title">${esc(t('settings.appearance'))}</div>
<div class="set-row"><div class="set-row-main"><div class="set-row-name">${esc(t('settings.density'))}</div><div class="set-row-desc">${esc(t('settings.densityDesc'))}</div></div></div>
<div class="segmented" data-density>
${DENSITIES.map(d => `<button data-d="${d}" class="${s().density === d ? 'is-active' : ''}" title="${esc(t('density.' + d))}">${icon(DENSITY_ICON[d])}<span class="seg-label">${esc(t('density.' + d))}</span></button>`).join('')}
</div>
<div class="set-row"><div class="set-row-main"><div class="set-row-name">${esc(t('settings.theme'))}</div></div>
<select class="select set-control" data-theme>${THEMES.map(th => `<option value="${th.id}"${s().theme === th.id ? ' selected' : ''}>${esc(t(th.nameKey))}</option>`).join('')}</select></div>
<div class="set-row"><div class="set-row-main"><div class="set-row-name">${esc(t('settings.mode'))}</div></div></div>
<div class="segmented" data-mode>
${[['dark', 'moon'], ['light', 'sun'], ['system', 'system']].map(([m, ic]) => `<button data-m="${m}" class="${s().mode === m ? 'is-active' : ''}" title="${esc(t('theme.' + m))}">${icon(ic)}<span class="seg-label">${esc(t('theme.' + m))}</span></button>`).join('')}
</div>
</div>
<div class="card">
<div class="card-title">${esc(t('settings.language'))}</div>
<div class="set-row"><div class="set-row-main"><div class="set-row-name">${esc(t('settings.language'))}</div><div class="set-row-desc">${esc(t('settings.languageDesc'))}</div></div>
<select class="select set-control" data-lang>${localeList().map(l => `<option value="${l.id}"${s().language === l.id ? ' selected' : ''}>${esc(t(l.nameKey))}</option>`).join('')}</select></div>
</div>
<div class="card">
<div class="card-title">${esc(t('settings.playback'))}</div>
<div class="set-row"><div class="set-row-main"><div class="set-row-name">${esc(t('settings.volume'))}</div></div>
<input class="range set-control" data-vol type="range" min="0" max="100" value="${Math.round(s().volume * 100)}"></div>
<div data-toggles></div>
</div>
<div class="card">
<div class="card-title">${esc(t('settings.storage'))}</div>
<div class="set-row"><div class="set-row-main"><div class="set-row-name">${esc(t('settings.tracks'))}</div></div><b class="mono" data-stat-tracks>…</b></div>
<div class="set-row"><div class="set-row-main"><div class="set-row-name">${esc(t('settings.covers'))}</div></div><b class="mono" data-stat-covers>…</b></div>
<div class="set-row"><div class="set-row-main"><div class="set-row-name">${esc(t('settings.collections'))}</div></div><b class="mono" data-stat-cols>…</b></div>
<div class="set-actions">
<button class="btn btn-s" data-clear-covers>${icon('trash')}<span>${esc(t('settings.clearCovers'))}</span></button>
<button class="btn btn-s btn-danger" data-reset>${icon('alert')}<span>${esc(t('settings.resetLibrary'))}</span></button>
</div>
</div>
<div class="card">
<div class="card-title">${esc(t('settings.about'))}</div>
<div class="set-row">
<span class="brand-mark">${icon('logo')}</span>
<div class="set-row-main"><div class="set-row-name brand-name">ONYX</div>
<div class="set-row-desc">${esc(t('settings.aboutText'))}</div></div>
<span class="muted mono" data-version>${esc(t('settings.version'))} 1.4.0</span>
</div>
<div class="chips set-chips"><span class="chip">HTML5</span><span class="chip">Capacitor</span><span class="chip">FFmpeg.wasm</span><span class="chip">IndexedDB</span></div>
</div>
</div>`;
outlet.appendChild(view);
function refreshLibrary() {
const { tracks, source } = store.get().library;
$('[data-source]', view).textContent = source ? source.name : t('settings.noSource');
$('[data-lib-count]', view).textContent = `${fmtNum(tracks.length)} ${plural('tracks', tracks.length)}`;
const bad = issuesCount(tracks);
const pill = $('[data-health-count]', view);
pill.textContent = bad ? t('health.pill', { n: bad }) : t('health.pillOk');
pill.classList.toggle('is-ok', !bad);
}
refreshLibrary();
$('[data-pick]', view).addEventListener('click', () => fileService.pickAndScan());
$('[data-rescan]', view).addEventListener('click', () => fileService.rescan());
$('[data-health]', view).addEventListener('click', () => router.navigate('/health'));
const toggles = $('[data-toggles]', view);
toggles.appendChild(toggleRow(t('settings.resume'), t('settings.resumeDesc'), s().resume, v => store.setSettings({ resume: v })));
toggles.appendChild(toggleRow(t('settings.keepQueue'), t('settings.keepQueueDesc'), s().keepQueue, v => store.setSettings({ keepQueue: v })));
$('[data-density]', view).addEventListener('click', e => {
const b = e.target.closest('[data-d]'); if (!b) return;
store.setSettings({ density: b.dataset.d }); applyDensity(b.dataset.d);
$$('[data-d]', view).forEach(x => x.classList.toggle('is-active', x === b));
toast(t('density.' + b.dataset.d), 'info', 1400);
});
$('[data-theme]', view).addEventListener('change', e => { store.setSettings({ theme: e.target.value }); applyTheme(e.target.value, s().mode); });
$('[data-mode]', view).addEventListener('click', e => {
const b = e.target.closest('[data-m]'); if (!b) return;
store.setSettings({ mode: b.dataset.m }); applyTheme(s().theme, b.dataset.m);
$$('[data-m]', view).forEach(x => x.classList.toggle('is-active', x === b));
});
$('[data-lang]', view).addEventListener('change', e => { store.setSettings({ language: e.target.value }); setLocale(e.target.value); });
const vol = $('[data-vol]', view);
const paintVol = () => vol.style.setProperty('--p', vol.value + '%');
paintVol();
vol.addEventListener('input', e => { player.setVolume(Number(e.target.value) / 100); paintVol(); });
async function refreshStats() {
const st = await db.stats();
$('[data-stat-tracks]', view).textContent = fmtNum(st.tracks);
$('[data-stat-covers]', view).textContent = fmtNum(st.covers);
$('[data-stat-cols]', view).textContent = fmtNum(st.collections);
}
$('[data-clear-covers]', view).addEventListener('click', async () => {
await db.covers.clear(); tagService.invalidateCovers();
toast(t('settings.coversCleared'), 'success'); refreshStats();
});
$('[data-reset]', view).addEventListener('click', async () => {
const ok = await confirmDialog({ title: t('settings.resetLibrary'), text: t('settings.resetConfirm'), confirmLabel: t('common.delete'), danger: true });
if (!ok) return;
player.stopAll();
await db.tracks.clear(); await db.covers.clear(); await db.kv.set('source', null);
tagService.invalidateCovers();
store.setTracks([], null); store.setScan({ status: 'idle', total: 0, done: 0, error: null });
toast(t('settings.libraryReset'), 'success'); refreshStats(); refreshLibrary();
});
refreshStats();
const un1 = store.subscribe(['settings'], () => {
$$('[data-m]', view).forEach(x => x.classList.toggle('is-active', x.dataset.m === s().mode));
$$('[data-d]', view).forEach(x => x.classList.toggle('is-active', x.dataset.d === s().density));
});
const un2 = store.subscribe(['library'], refreshLibrary);
return () => { un1(); un2(); };
}