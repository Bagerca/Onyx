// js/views/playerView.js
/* ============================================================
ONYX · Экран «Сейчас играет» — оркестратор.
УНИФИКАЦИЯ: deep-link → utils/resolveTrack.js (общий с editor/trim);
«Назад» → router.back('/library'). Остальное без изменений.
· год выпуска НЕ выводится на экране плеера — в чипах только
альбом и жанр (год остаётся в редакторе/деталях/health);
· имена авторов и фитующих кликабельны: creditsHtml(tr,{link:true})
рендерит кнопки [data-artist], делегированный клик открывает
профиль исполнителя (#/artists/:key).
ЗАГОЛОВОК: ведёт player/title.js — одна строка, длинный хвост
растворяется в градиенте только при реальном переполнении.
КОНТУРНЫЙ ПУЛЬС: вместо 5-полосного EQ на обложке —
components/coverPulse.js (дуги по контуру + свечение и «дыхание»
обложки от баса). refs.eq заменён на refs.pulse/refs.pulseEl;
cover.js больше не монтирует spectrum, transport не трогает eq.
НОВОЕ (адаптивная тема Onyx Adaptive):
· акцент экрана = цвет ТЕКУЩЕГО трека (trackColorService),
записанный скоуп-переменными на .pv-root через accentPalette.
Остальное приложение остаётся нейтральным: скоуп не выходит
за пределы экрана, мини-плеер и списки не красятся;
· мгновенная покраска сохранённым цветом + ленивый авто-расчёт
(ensureColor) с токен-защитой от гонок при смене трека;
· сигнатура id|coverKey|theme|mode отсекает повторные записи;
MutationObserver за data-mode/data-theme ловит и смену темы в
настройках, и системный переворот режима (applyTheme меняет
dataset без изменения settings.mode);
· шторка очереди (<dialog> в top-layer, ВНЕ .pv-root) получает
ту же палитру на свой корень, иначе строки остались бы серыми;
· событие 'onyx:trackcolor' (ручной цвет/bulk/перезагрузка JSON)
форсирует пересчёт для играющего трека.
Модули:
player/dom.js        каркас + портал в <body> + нижний инсет
player/adapter.js    команды к components/player.js
player/backdrop.js   кроссфейд запечённого стекла + цвет ауры
player/cover.js      обложка, плейсхолдер, 3D-наклон
components/coverPulse.js  контурный пульс + дыхание обложки
player/title.js      однострочный заголовок + градиентный хвост
player/progress.js   перемотка: drag/клавиатура/досчётка
player/transport.js  play/prev/next/shuffle/repeat + громкость
player/actions.js    Теги / Обрезать
player/queueSheet.js очередь воспроизведения
Плюс: плавная полоса хотбара (components/miniProgress.js).
============================================================ */
import store from '../store.js';
import router from '../router.js';
import collectionService from '../services/collectionService.js';
import trackColorService from '../services/trackColorService.js';
import { creditsHtml, creditsText } from '../utils/credits.js';
import { esc } from '../utils/helpers.js';
import { resolveTrack } from '../utils/resolveTrack.js';
import { buildPalette, applyAccentVars } from '../utils/accentPalette.js';
import { ADAPTIVE_THEME_ID } from '../themes.js';
import { toast } from '../components/modal.js';
import { t } from '../utils/strings.js';
import { initMiniProgress } from '../components/miniProgress.js';
import { createCoverPulse } from '../components/coverPulse.js';
import { buildScreen, buildEmpty, mountPortal, bindBottomInset } from './player/dom.js';
import { createBackdrop } from './player/backdrop.js';
import { createCover } from './player/cover.js';
import { createTitle } from './player/title.js';
import { createProgress } from './player/progress.js';
import { createTransport } from './player/transport.js';
import { createActions } from './player/actions.js';
import { openQueueSheet } from './player/queueSheet.js';
import * as cmd from './player/adapter.js';
/* - Legacy-алиасы триммера: #/trimmer… → канонический #/trim… - */
function fixLegacyHash() {
const h = location.hash || '';
if (!/^#\/trimmer(\/|\?|$)/.test(h)) return;
const canonical = '#/trim' + h.slice('#/trimmer'.length);
console.log('[PlayerScreen] legacy-роут триммера →', canonical);
try { location.replace(canonical); }
catch (e) { console.warn('[PlayerScreen] alias replace', e && e.message); }
}
window.addEventListener('hashchange', fixLegacyHash);
fixLegacyHash();
/* Плавный хотбар — живёт всё время приложения, не только на экране плеера */
try { initMiniProgress(); }
catch (e) { console.warn('[PlayerScreen] miniProgress не стартовал:', e && e.message); }
function goBack() { router.back('/library'); }
export function mount(outlet, ctx) {
/* Якорь .player-view нужен glass-runtime (utils/backdrop.js). */
const anchor = document.createElement('section');
anchor.className = 'view player-view';
anchor.setAttribute('aria-hidden', 'true');
outlet.appendChild(anchor);
const routeTrack = resolveTrack(ctx);
if (routeTrack && routeTrack.id !== cmd.state().currentId) {
console.log('[PlayerScreen] deep-link → трек', routeTrack.id);
cmd.playTrack(routeTrack.id);
}
const current = cmd.trackOf(cmd.state().currentId) || routeTrack;
/* - Пустое состояние - */
if (!current) {
const empty = buildEmpty('Откройте библиотеку и запустите любой трек — он появится здесь.');
const unmount = mountPortal(empty);
const onBack = () => goBack();
const onLib = () => router.navigate('/library');
empty.querySelector('[data-back]').addEventListener('click', onBack);
const libBtn = empty.querySelector('[data-lib]');
if (libBtn) libBtn.addEventListener('click', onLib);
const un = store.subscribe(['player'], () => {
if (cmd.state().currentId) router.navigate('/track/' + cmd.state().currentId);
}, s => [s.player.currentId]);
console.log('[PlayerScreen] пустое состояние (нет текущего трека)');
return () => {
un();
empty.querySelector('[data-back]').removeEventListener('click', onBack);
if (libBtn) libBtn.removeEventListener('click', onLib);
unmount();
anchor.remove();
};
}
/* - Каркас и ссылки - */
const root = buildScreen();
const unmountPortal = mountPortal(root);
const q = sel => root.querySelector(sel);
const refs = {
root,
bdA: q('[data-bd-a]'), bdB: q('[data-bd-b]'),
back: q('[data-back]'), queueBtn: q('[data-queue]'), qBadge: q('[data-qbadge]'),
scroll: q('[data-scroll]'),
coverWrap: q('[data-cover-wrap]'), cover: q('[data-cover]'),
coverPh: q('[data-cover-ph]'),
pulseEl: q('[data-cover-pulse]'), pulse: q('[data-pulse]'),
title: q('[data-title]'), artist: q('[data-artist]'), tags: q('[data-tags]'),
progress: q('[data-progress]'), seekWrap: q('[data-seek-wrap]'),
seek: q('[data-seek]'), bubble: q('[data-bubble]'),
cur: q('[data-cur]'), dur: q('[data-dur]'),
play: q('[data-play]'), prev: q('[data-prev]'), next: q('[data-next]'),
shuffle: q('[data-shuffle]'), repeat: q('[data-repeat]'), repeatOne: q('[data-repeat-one]'),
mute: q('[data-mute]'), vol: q('[data-vol]'),
volWrap: q('[data-vol-wrap]'), volPct: q('[data-vol-pct]'),
actions: q('[data-actions]')
};
const unbindBottom = bindBottomInset(root);
const backdrop = createBackdrop(refs);
const cover = createCover(refs);
const pulse = createCoverPulse({ canvas: refs.pulse, cover: refs.cover, pulseEl: refs.pulseEl });
const title = createTitle(refs.title);
const progress = createProgress(refs);
const transport = createTransport(refs);
const actions = createActions(refs, () => cmd.trackOf(cmd.state().currentId));
/* ---------- Адаптивная тема: акцент трека на скоупе экрана ---------- */
let accentToken = 0;
let accentHex = null;
let accentSig = '';
const resolvedMode = () => (document.documentElement.dataset.mode === 'light' ? 'light' : 'dark');
function applyTrackAccent(tr) {
const st = store.get().settings;
const mode = resolvedMode();
const sig = tr
? `${tr.id}|${tr.coverKey || ''}|${st.theme}|${mode}`
: `none|${st.theme}|${mode}`;
if (sig === accentSig) return;
accentSig = sig;
const mine = ++accentToken;
if (!tr || st.theme !== ADAPTIVE_THEME_ID) {
accentHex = null;
applyAccentVars(root, null);   // Onyx Green / нет трека — снимаем скоуп
return;
}
/* Мгновенно — сохранённый цвет (без flash нейтральным), затем
ленивый авто-расчёт: обложка могла смениться после записи JSON. */
const cached = trackColorService.getColor(tr);
accentHex = cached;
applyAccentVars(root, cached ? buildPalette(cached, mode) : null);
trackColorService.ensureColor(tr).then(hex => {
if (mine !== accentToken) return;          // трек/тема сменились пока считали
if (hex === accentHex) return;
accentHex = hex;
applyAccentVars(root, hex ? buildPalette(hex, resolvedMode()) : null);
if (hex) console.log('[PlayerScreen] акцент трека:', tr.name, hex);
}).catch(e => console.warn('[PlayerScreen] цвет трека:', e && e.message));
}
/* Тема/режим меняются на <html>: ловим и настройки, и системный
переворот (applyTheme пишет dataset без изменения settings.mode). */
let accentMo = null;
try {
accentMo = new MutationObserver(() => applyTrackAccent(cmd.trackOf(cmd.state().currentId)));
accentMo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode', 'data-theme'] });
} catch (e) { console.warn('[PlayerScreen] accent observer:', e && e.message); }
/* Ручной цвет / массовый подбор / перезагрузка JSON. */
const onTrackColor = e => {
const id = e.detail && e.detail.id;
const tr = cmd.trackOf(cmd.state().currentId);
if (id && tr && id !== tr.id) return;
accentSig = '';
applyTrackAccent(tr);
};
window.addEventListener('onyx:trackcolor', onTrackColor);
/* - Шапка - */
const onBack = () => goBack();
refs.back.addEventListener('click', onBack);
const onQueue = () => {
try {
const p = cmd.state();
const ids = (p.queue && p.queue.length) ? p.queue : (p.currentId ? [p.currentId] : []);
const tracks = ids.map(id => cmd.trackOf(id)).filter(Boolean);
const sheet = openQueueSheet({
tracks,
currentId: p.currentId,
onPick: id => cmd.playTrack(id),
onClear: () => cmd.clearQueue()
});
/* <dialog> живёт в top-layer ВНЕ .pv-root — наследования скоупа
нет, поэтому палитра ставится на корень шторки отдельно. */
if (sheet && sheet.el && accentHex && store.get().settings.theme === ADAPTIVE_THEME_ID) {
applyAccentVars(sheet.el, buildPalette(accentHex, resolvedMode()));
}
} catch (e) {
console.warn('[PlayerScreen] очередь не открылась:', e && e.message);
toast('Не удалось открыть очередь', 'warning');
}
};
refs.queueBtn.addEventListener('click', onQueue);
/* - Кликабельные имена авторов → профиль исполнителя - */
const onArtistClick = e => {
const btn = e.target.closest('[data-artist]');
if (!btn || !refs.artist.contains(btn)) return;
e.stopPropagation();
const key = btn.dataset.artist;
if (!key) return;
const g = collectionService.artistByKey(key);
if (!g) {
console.warn('[PlayerScreen] профиль исполнителя не найден:', key);
toast(t('artists.notFound'), 'warning');
return;
}
console.log('[PlayerScreen] артист →', g.key);
router.navigate('/artists/' + encodeURIComponent(g.key));
};
refs.artist.addEventListener('click', onArtistClick);
/* - Инфо о треке - */
let shownId = null;
function refreshTrack() {
const tr = cmd.trackOf(cmd.state().currentId);
if (!tr) return;
if (tr.id !== shownId) {
shownId = tr.id;
backdrop.update(tr);
cover.update(tr);
}
applyTrackAccent(tr);
title.set(tr.title || tr.name || '');
refs.artist.innerHTML = creditsHtml(tr, { link: true });
refs.artist.title = creditsText(tr);
/* Год выпуска на экране плеера не показываем — только альбом и жанр. */
refs.tags.innerHTML = [tr.album, tr.genre]
.filter(Boolean)
.map(c => `<span class="pv-tag">${esc(c)}</span>`)
.join('');
const n = (cmd.state().queue || []).length;
refs.qBadge.hidden = n === 0;
refs.qBadge.textContent = n > 99 ? '99+' : String(n);
/* Теги могли изменить высоту строки инфо — перепроверяем хвост. */
title.refresh();
}
const un1 = store.subscribe(['player', 'library'], refreshTrack,
s => [s.player.currentId, s.player.queue, s.library.tracks]);
refreshTrack();
/* Space — play/pause, когда фокус не на контроле */
const onKey = e => {
if (e.code !== 'Space') return;
const tag = e.target && e.target.tagName;
if (/^(INPUT|BUTTON|TEXTAREA|SELECT)$/.test(tag || '')) return;
e.preventDefault();
cmd.toggle();
};
root.addEventListener('keydown', onKey);
requestAnimationFrame(() => { try { root.focus({ preventScroll: true }); } catch { /* noop */ } });
console.log('[PlayerScreen] экран открыт:', shownId);
return () => {
un1();
accentToken++;
if (accentMo) { try { accentMo.disconnect(); } catch (_) { /* noop */ } accentMo = null; }
window.removeEventListener('onyx:trackcolor', onTrackColor);
applyAccentVars(root, null);   // скоуп снят до сноса портала
root.removeEventListener('keydown', onKey);
refs.back.removeEventListener('click', onBack);
refs.queueBtn.removeEventListener('click', onQueue);
refs.artist.removeEventListener('click', onArtistClick);
actions.destroy();
transport.destroy();
progress.destroy();
title.destroy();
pulse.destroy();
cover.destroy();
backdrop.destroy();
unbindBottom();
unmountPortal();
anchor.remove();
console.log('[PlayerScreen] экран закрыт, ресурсы освобождены');
};
}