// js/components/backdropLayers.js
/* ============================================================
ONYX · ЕДИНЫЙ контроллер двухслойного фона (плеер + альбом +
профиль исполнителя). Раньше эта логика жила только в
views/player/backdrop.js вместе с кэшем и запеканием — теперь:
· данные (кэш/запекание) — utils/backdrop.js resolveBackdrop;
· этот модуль — только поведение слоёв: кроссфейд, токены,
  гашение чужого фона при смене субъекта, таймаут, аура.
Гарантии (перенесены из плеера 1:1):
· фон прошлого субъекта НЕ переживает смену id (fadeOut сразу);
· нет обложки → hardClear (честное состояние, только аура);
· незагрузившийся слой гасится по таймауту, а не висит вечно;
· повторный update с тем же url не пересобирает слои.
URL принадлежат конвейеру (bdUrls LRU) — контроллер их НЕ ревокает.
============================================================ */
import { dominantColor } from '../utils/backdrop.js';
const LOAD_TIMEOUT_MS = 3000;
/**
* @param {Object} o
* @param {HTMLImageElement} o.a  первый слой
* @param {HTMLImageElement} o.b  второй слой
* @param {HTMLElement} [o.root] куда писать переменную ауры
* @param {(subject:any)=>Promise<{url:string,prebaked:boolean}|null>} o.resolve
* @param {(subject:any)=>string} [o.idOf] идентичность субъекта
* @param {string} [o.glowVar] CSS-переменная ауры
*/
export function createBackdropLayers({
a, b,
root = document.documentElement,
resolve,
idOf = s => (s && s.id) || '',
glowVar = '--pv-art-glow',
}) {
const layers = [a, b];
if (!a || !b || typeof resolve !== 'function') {
console.warn('[BackdropLayers] слои или resolve не заданы — модуль не смонтирован');
return { update() {}, clear() {}, destroy() {} };
}
let alive = true;
let token = 0;
let slot = 0;
let currentId = null;
let shownUrl = null;
let loadTimer = 0;
/** Гасим оба слоя: фон прошлого субъекта исчезает немедленно. */
function fadeOut() {
clearTimeout(loadTimer);
loadTimer = 0;
layers.forEach(im => im.classList.remove('is-visible'));
root.style.removeProperty(glowVar);
}
/** Полная очистка: ни картинки, ни ауры — обложки нет. */
function hardClear() {
fadeOut();
shownUrl = null;
layers.forEach(im => {
im.onload = null;
im.onerror = null;
im.classList.remove('is-raw');
im.removeAttribute('src');
});
}
function show(url, prebaked, mine) {
if (url === shownUrl && layers[slot].classList.contains('is-visible')) return;
const next = layers[slot ^ 1];
const prev = layers[slot];
slot ^= 1;
next.classList.toggle('is-raw', !prebaked);
next.onload = () => {
if (!alive || mine !== token) return;
clearTimeout(loadTimer);
loadTimer = 0;
shownUrl = url;
next.classList.add('is-visible');
prev.classList.remove('is-visible');
};
next.onerror = () => {
if (!alive || mine !== token) return;
console.warn('[BackdropLayers] фон не загрузился');
fadeOut();
};
next.src = url;
if (next.complete && next.naturalWidth > 0) next.onload();
clearTimeout(loadTimer);
loadTimer = setTimeout(() => {
if (!alive || mine !== token) return;
if (!next.classList.contains('is-visible')) {
console.warn('[BackdropLayers] фон не проявился за ' + LOAD_TIMEOUT_MS + 'мс — гашу слой');
fadeOut();
}
}, LOAD_TIMEOUT_MS);
}
async function glow(url, mine) {
const color = await dominantColor(url);
if (!alive || mine !== token) return;
if (color) root.style.setProperty(glowVar, color);
else root.style.removeProperty(glowVar);
}
async function update(subject) {
const mine = ++token;
if (!subject) { currentId = null; hardClear(); return; }
const id = idOf(subject);
if (currentId !== id) {
currentId = id;
fadeOut(); // ← ключевая гарантия: чужой фон не переживает смену субъекта
}
let res = null;
try { res = await resolve(subject); }
catch (e) { console.warn('[BackdropLayers] resolve:', e && e.message); }
if (!alive || mine !== token) return;
if (!res || !res.url) { hardClear(); return; }
show(res.url, !!res.prebaked, mine);
glow(res.url, mine);
}
// TODO: Future Enhancement — параллакс слоёв от гироскопа/pointer.
return {
update,
clear() { hardClear(); },
destroy() {
alive = false;
token++;
clearTimeout(loadTimer);
loadTimer = 0;
hardClear();
},
};
}
export default { createBackdropLayers };