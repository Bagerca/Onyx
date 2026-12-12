/* ============================================================
ONYX · Плеер. Абстракция движка: HTML5 Audio (web) и native
(@capgo/native-audio) для APK: фон/foreground service/локскрин.
Очередь, shuffle, repeat, resume.
Системный медиа-плеер вынесен в services/mediaSessionService.js:
метаданные, полоса перемотки, кнопки уведомления и локскрина.
Foreground service: иконка-силуэт ic_stat_onyx с деградацией,
остановка вместе со stopAll() — без «зомби-уведомления».
Спектр: web — реальный FFT, native — аудио-отпечаток трека.
============================================================ */
// TODO: Future Enhancement — кроссфейд между треками
import store from '../store.js';
import fileService from '../services/fileService.js';
import tagService from '../services/tagService.js';
import visualizer from '../services/visualizerService.js';
import mediaSession from '../services/mediaSessionService.js';
import { isNative, capPlugin, clamp, debounce } from '../utils/helpers.js';
import { toast } from './modal.js';
import { t } from '../utils/strings.js';
const P = () => store.get().player;
const urlCache = new Map();
let pendingSeek = 0, lastTimeTick = 0;
/* ---------- HTML5 движок ---------- */
const audio = new Audio();
audio.preload = 'metadata';
const html5 = {
name: 'html5',
load(url) { audio.src = url; audio.load(); },
play() { return audio.play(); },
pause() { audio.pause(); },
seek(sec) { audio.currentTime = sec; },
volume(v) { audio.volume = v; },
stop() { audio.pause(); audio.removeAttribute('src'); try { audio.load(); } catch {} }
};
audio.addEventListener('timeupdate', () => {
const now = performance.now();
if (now - lastTimeTick < 250) return;
lastTimeTick = now;
store.setPlayer({ position: audio.currentTime || 0 });
});
audio.addEventListener('loadedmetadata', () => {
if (Number.isFinite(audio.duration)) store.setPlayer({ duration: audio.duration });
if (pendingSeek > 0) { try { audio.currentTime = pendingSeek; } catch {} pendingSeek = 0; }
});
audio.addEventListener('play', () => { store.setPlayer({ playing: true }); visualizer.resume(); });
audio.addEventListener('pause', () => store.setPlayer({ playing: false }));
audio.addEventListener('ended', () => onEnded());
audio.addEventListener('error', () => {
if (!audio.getAttribute('src')) return;
console.error('[Player] ошибка загрузки', audio.src);
toast(t('player.loadError'), 'error');
store.setPlayer({ playing: false });
});
/* ---------- Native движок (APK) ---------- */
function makeNative() {
const NA = capPlugin('NativeAudio');
if (!NA || typeof NA.preload !== 'function' || typeof NA.play !== 'function') return null;
let current = null, poll = null, fgStarted = false, fgIcon = null;
function startPoll() {
stopPoll();
poll = setInterval(async () => {
try {
if (typeof NA.getCurrentPosition === 'function') { const r = await NA.getCurrentPosition({ assetId: current }); store.setPlayer({ position: r.position || 0 }); }
if (typeof NA.getDuration === 'function') { const d = await NA.getDuration({ assetId: current }); if (d && d.duration) store.setPlayer({ duration: d.duration }); }
} catch {}
}, 500);
}
function stopPoll() { if (poll) { clearInterval(poll); poll = null; } }
/* Уведомление: title = трек, text = исполнитель.
smallIcon обязан быть drawable-силуэтом; ic_launcher (mipmap) —
последний резерв, чтобы фон не умер из-за отсутствующего ресурса. */
async function startForeground() {
if (fgStarted || typeof NA.startForegroundService !== 'function') return;
const tr = store.findTrack(P().currentId);
const payload = { title: tr ? tr.title : 'Onyx', text: (tr && tr.artist) || t('player.nowPlaying') };
const icons = fgIcon ? [fgIcon] : ['ic_stat_onyx', 'ic_launcher', null];
for (const ic of icons) {
try {
await NA.startForegroundService(ic ? { ...payload, smallIcon: ic } : { ...payload });
fgStarted = true; fgIcon = ic;
console.log('[Player] foreground service запущен, иконка:', ic || 'по умолчанию');
return;
} catch (e) { console.warn('[Player] foreground service (' + (ic || 'default') + ')', e && e.message); }
}
console.error('[Player] foreground service не запустился — фон может быть ограничен системой');
}
async function stopForeground() {
if (!fgStarted) return;
fgStarted = false;
if (typeof NA.stopForegroundService !== 'function') return;
try { await NA.stopForegroundService(); console.log('[Player] foreground service остановлен'); }
catch (e) { console.warn('[Player] stopForegroundService', e && e.message); }
}
async function updateForeground(track) {
if (!fgStarted || !track) return;
const payload = { title: track.title, text: track.artist || t('player.nowPlaying') };
for (const m of ['updateForegroundService', 'setForegroundServiceMetadata', 'updateNotification']) {
if (typeof NA[m] !== 'function') continue;
try { await NA[m](fgIcon ? { ...payload, smallIcon: fgIcon } : payload); return; }
catch (e) { console.warn('[Player] ' + m, e && e.message); }
}
}
try { if (typeof NA.addListener === 'function') NA.addListener('complete', () => onEnded()); } catch {}
return {
name: 'native',
async load(url) {
if (current) { try { await NA.stop({ assetId: current }); } catch {} }
current = 'onyx-track';
await NA.preload({ assetId: current, assetPath: url, audioChannelNum: 2, isUrl: true });
},
async play() {
// Разрешение спрашиваем параллельно: звук не должен ждать диалог
mediaSession.ensurePermission().catch(() => {});
await startForeground();
if (typeof NA.resume === 'function' && P().position > 0) { try { await NA.resume({ assetId: current }); } catch { await NA.play({ assetId: current }); } }
else await NA.play({ assetId: current });
startPoll();
},
async pause() { try { await NA.pause({ assetId: current }); } catch {} stopPoll(); },
async seek(sec) { if (typeof NA.seek === 'function') { try { await NA.seek({ assetId: current, time: sec }); } catch {} } },
async volume(v) { try { await NA.setVolume({ assetId: current, volume: v }); } catch {} },
async stop() { stopPoll(); try { await NA.stop({ assetId: current }); } catch {} await stopForeground(); },
updateForeground
};
}
let engine = html5;
/* ---------- Контроллер ---------- */
async function getUrl(track) {
if (urlCache.has(track.id)) return urlCache.get(track.id);
const url = await fileService.playableUrl(track);
urlCache.set(track.id, url);
if (urlCache.size > 30) {
for (const [id, u] of urlCache) {
if (id !== P().currentId && u.startsWith('blob:')) { URL.revokeObjectURL(u); urlCache.delete(id); }
if (urlCache.size <= 30) break;
}
}
return url;
}
/* Обложка + метаданные в системный плеер; не блокирует звук */
function publishTrack(track) {
tagService.coverUrl(track)
.then(url => mediaSession.setTrack(track, url || ''))
.catch(() => mediaSession.setTrack(track, ''));
if (engine.updateForeground) { try { engine.updateForeground(track); } catch (e) { console.warn('[Player] updateForeground', e); } }
}
export async function playTrack(id, { autoplay = true, position = 0 } = {}) {
const track = store.findTrack(id);
if (!track) { toast(t('player.loadError'), 'error'); return; }
try {
const url = await getUrl(track);
pendingSeek = position;
store.setPlayer({ currentId: id, position, duration: track.duration || 0, playing: false });
await engine.load(url);
engine.volume(P().muted ? 0 : P().volume);
if (autoplay) await engine.play();
// Спектр: web — реальный FFT, native — отпечаток трека в фоне
if (engine === html5) { visualizer.attachAudio(audio).then(() => visualizer.resume()).catch(() => {}); }
visualizer.setTrack(track).catch(() => {});
publishTrack(track);
mediaSession.setPosition(position, track.duration || 0, true);
console.log(`[Player] ▶ ${track.title} (${engine.name})`);
} catch (e) {
console.error('[Player] playTrack', e);
if (e && e.code === 'needRescan') toast(t('player.needRescan'), 'warning');
else toast(t('player.loadError'), 'error');
store.setPlayer({ playing: false });
}
}
export async function playPause() {
if (!P().currentId) return;
try {
if (P().playing) await engine.pause();
else { visualizer.resume(); await engine.play(); }
} catch (e) { console.warn('[Player] playPause', e); store.setPlayer({ playing: false }); }
}
export function setQueue(ids, startId) { store.setPlayer({ queue: ids.slice() }); if (startId) playTrack(startId); }
export function addToQueue(id) { if (P().queue.includes(id)) return; store.setPlayer({ queue: [...P().queue, id] }); toast(t('toast.queueAdded'), 'success'); }
export function playNext(id) { const q = P().queue.filter(x => x !== id); q.splice(q.indexOf(P().currentId) + 1, 0, id); store.setPlayer({ queue: q }); toast(t('toast.queueNext'), 'success'); }
export function clearQueue() { store.setPlayer({ queue: P().currentId ? [P().currentId] : [] }); }
function nextIndex(auto) {
const { queue, currentId, shuffle, repeat } = P();
if (!queue.length) return null;
if (shuffle && queue.length > 1) { let i; do { i = Math.floor(Math.random() * queue.length); } while (queue[i] === currentId); return i; }
const i = queue.indexOf(currentId);
if (i + 1 < queue.length) return i + 1;
if (repeat === 'all' || !auto) return 0;
return null;
}
export function next(auto = false) { const i = nextIndex(auto); if (i == null) { engine.pause(); store.setPlayer({ playing: false }); return; } playTrack(P().queue[i]); }
export function prev() {
const { queue, currentId, position } = P();
if (position > 3 || !queue.length) { seek(0); return; }
const i = queue.indexOf(currentId);
playTrack(queue[(i - 1 + queue.length) % queue.length]);
}
function onEnded() { if (P().repeat === 'one') { seek(0); engine.play(); return; } next(true); }
export function seek(sec) {
const d = P().duration || 0;
const v = clamp(sec, 0, d || sec);
try { engine.seek(v); } catch {}
store.setPlayer({ position: v });
mediaSession.setPosition(v, d, true);
}
export function setVolume(v) { v = clamp(v, 0, 1); store.setPlayer({ volume: v, muted: v === 0 ? P().muted : false }); store.setSettings({ volume: v }); engine.volume(P().muted ? 0 : v); }
export function toggleMute() { const m = !P().muted; store.setPlayer({ muted: m }); engine.volume(m ? 0 : P().volume); }
export function cycleRepeat() { const order = ['off', 'all', 'one']; const r = order[(order.indexOf(P().repeat) + 1) % 3]; store.setPlayer({ repeat: r }); toast(t('player.repeat.' + r), 'info', 1600); }
export function toggleShuffle() { const s = !P().shuffle; store.setPlayer({ shuffle: s }); toast(t(s ? 'player.shuffle.on' : 'player.shuffle.off'), 'info', 1600); }
export function stopAll() {
engine.stop();
store.setPlayer({ currentId: null, queue: [], playing: false, position: 0, duration: 0 });
visualizer.setTrack(null);
mediaSession.clear();
}
const persist = debounce(() => {
const { queue, currentId, position, repeat, shuffle } = P();
store.persistResume({ queue: store.get().settings.keepQueue ? queue : [], currentId, position, repeat, shuffle });
}, 1500);
export function init() {
if (isNative()) { const n = makeNative(); if (n) engine = n; else console.warn('[Player] NativeAudio недоступен, HTML5 fallback'); }
audio.volume = P().volume;
mediaSession.init({
toggle: () => playPause(),
next: () => next(),
prev: () => prev(),
seek: sec => seek(sec),
stop: () => stopAll()
});
store.subscribe(['player'], s => {
persist();
mediaSession.setPlaying(s.player.playing);
mediaSession.setPosition(s.player.position, s.player.duration);
});
const r = store.loadResume();
const s = store.get().settings;
if (r && s.resume && r.currentId && store.findTrack(r.currentId)) {
store.setPlayer({ queue: (r.queue || []).filter(id => store.findTrack(id)), repeat: r.repeat || 'off', shuffle: !!r.shuffle });
playTrack(r.currentId, { autoplay: false, position: r.position || 0 });
console.log('[Player] resume восстановлен');
}
}
export default { init, playTrack, playPause, setQueue, addToQueue, playNext, clearQueue, next, prev, seek, setVolume, toggleMute, cycleRepeat, toggleShuffle, stopAll };