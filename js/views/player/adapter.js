// js/views/player/adapter.js
/* ============================================================
ONYX · Адаптер команд плеера.
ИЗМЕНЕНО (партия W2): ПРОБИНГ АЛИАСОВ УДАЛЁН.
Прежняя версия перебирала по 3–4 имени на команду
('toggle','togglePlay','playPause','togglePlayback';
'next','nextTrack','playNext','skipNext'; …). Контракт фасада
components/player.js фиксирован и известен заранее, поэтому
перебор не давал гибкости, зато давал два реальных риска:
1) ЛОЖНОЕ СОВПАДЕНИЕ. В списке next стоял playNext — а это
   «добавить трек следующим» (addToQueue-семантика), не
   «перейти к следующему». Любое переименование next превратило
   бы кнопку «далее» в тихое изменение очереди;
2) МАСКИРОВКА ОШИБОК. Перебор глотал отсутствие метода и молча
   уходил на следующий вариант — рассинхрон UI и движка было
   не видно в логах.
Теперь: один вызов известного метода фасада, try/catch, честный
warn при его отсутствии и прежний fallback в Store там, где он
и был (единственный источник правды). patchStore зовёт только
store.setPlayer — 'patchPlayer' в Store никогда не существовал.
Публичная поверхность НЕ изменилась: state, trackOf, toggle,
next, prev, seek, playTrack, setVolume, toggleMute, toggleShuffle,
cycleRepeat, clearQueue — потребители (playerView, deepLink,
info, progress, transport, queueSheet) не правятся.
============================================================ */
import player from '../../components/player.js';
import store from '../../store.js';
export const state = () => (store.get().player || {});
export const trackOf = id => (id ? store.findTrack(id) : null) || null;
/** Один известный метод фасада. ok=false — метода нет или он упал. */
function call(name, ...args) {
const fn = player && player[name];
if (typeof fn !== 'function') {
console.warn('[PlayerScreen] команда недоступна в фасаде плеера:', name);
return { ok: false };
}
try { return { ok: true, value: fn.apply(player, args) }; }
catch (e) {
console.warn('[PlayerScreen] команда ' + name + ' упала:', e && e.message);
return { ok: false };
}
}
function patchStore(patch) {
if (typeof store.setPlayer !== 'function') {
console.warn('[PlayerScreen] Store не принимает патч плеера', patch);
return false;
}
try { store.setPlayer(patch); return true; }
catch (e) { console.warn('[PlayerScreen] setPlayer', e && e.message); return false; }
}
export function toggle() { call('playPause'); }
export function next() { call('next'); }
export function prev() { call('prev'); }
export function seek(seconds) {
const s = Math.max(0, Number(seconds) || 0);
if (!call('seek', s).ok) patchStore({ position: s });
}
export function playTrack(id) {
if (!id) return;
if (!call('playTrack', id, { autoplay: true }).ok) {
patchStore({ currentId: id, position: 0, playing: false });
}
}
export function setVolume(v) {
const vol = Math.min(1, Math.max(0, Number(v) || 0));
if (!call('setVolume', vol).ok) patchStore({ volume: vol, muted: false });
}
export function toggleMute() {
if (!call('toggleMute').ok) patchStore({ muted: !state().muted });
}
export function toggleShuffle() {
if (!call('toggleShuffle').ok) patchStore({ shuffle: !state().shuffle });
}
export function cycleRepeat() {
if (!call('cycleRepeat').ok) {
const cur = state().repeat;
const mode = cur === 'off' || !cur ? 'all' : (cur === 'all' ? 'one' : 'off');
patchStore({ repeat: mode });
}
}
export function clearQueue() {
if (!call('clearQueue').ok) patchStore({ queue: [] });
}
/* TODO: Future Enhancement — gapless/crossfade команды нативного
движка (Media3) прокинуть сюда же, экран менять не придётся. */