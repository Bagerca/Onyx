// js/views/collections/list/covers.js
/* ============================================================
ONYX · Обложки карточек коллекций (сетка + подсказки поиска).
Выделено из listView: раньше pool, ddCovers, ddBacks,
artistFrontUrl/artistBackUrl и покраска слотов жили в одном
замыкании с рендером сетки.
Правила:
· альбом → обложка коллекции;
· артист → первый найденный аватар участников;
· задний слот duo — ВТОРОЙ найденный аватар (только merged).
Перебор имён участников один на приложение —
artistAvatarService.resolveGroup (дедуп и grace-revoke внутри).
Токен paint гасит устаревшие ответы после перерисовки сетки.
URL принадлежат сервисам — модуль их НЕ ревокает.
ИЗМЕНЕНО (ФИКС «объединил два профиля без картинок — вместо
аватара обложка трека»): удалён фолбэк «merged-группа без
аватаров → обложка трека группы». Он дублировал ту же ошибку,
что и герой профиля (artist/avatar.js), и выдавал случайную
запись за лицо исполнителя. Теперь слот аватара исполнителя —
только файл-аватар; нет файла → карточка рисует свой канонический
плейсхолдер icon('user') (collectionCard.artistCardHtml), а duo
получает честную пустую заднюю пластину. Альбомы не затронуты:
их обложка по-прежнему берётся из collectionService.coverUrl.
Контракт: createCardCovers({grid, getMode})
→ { urlFor, backFor, resolve, paint, invalidateBacks, clear, destroy }.
============================================================ */
import collectionService from '../../../services/collectionService.js';
import artistAvatarService from '../../../services/artistAvatarService.js';
import perf from '../../../utils/perf.js';
import { createPool } from '../../../utils/pool.js';
import { groupNames } from '../shared.js';

export function createCardCovers({ grid, getMode, limit = null } = {}) {
if (!grid || typeof getMode !== 'function') {
console.warn('[Collections] covers: grid/getMode не заданы — обложки не подключены');
return {
urlFor() { return null; },
backFor() { return null; },
async resolve() { return null; },
paint() {}, invalidateBacks() {}, clear() {}, destroy() {},
};
}
const pool = createPool(limit || perf.caps().coversConcurrency);
const fronts = new Map();   // id → передняя обложка/аватар | null
const backs = new Map();    // id объединённой группы → задний аватар | null
let alive = true;
let token = 0;
const urlFor = it => (it ? (fronts.get(it.id) || null) : null);
const backFor = it => (it ? (backs.get(it.id) || null) : null);

/* Передний арт: альбом → обложка коллекции; артист → аватар.
Аватара нет → null (карточка покажет плейсхолдер исполнителя). */
async function resolveFront(it) {
if (!it) return null;
if (getMode() === 'albums') {
try { return await collectionService.coverUrl(it); }
catch (e) { console.warn('[Collections] обложка альбома:', it.name, e && e.message); return null; }
}
const found = await artistAvatarService.resolveGroup(groupNames(it), { count: 1 });
return found[0] ? found[0].url : null;
}

/* Задний арт duo — второй найденный аватар участников. */
async function resolveBack(it) {
if (!it || !it.merged) return null;
const found = await artistAvatarService.resolveGroup(groupNames(it), { count: 2 });
return found[1] ? found[1].url : null;
}

/** Для подсказок поиска: резолв с тем же кэшем, что у сетки. */
async function resolve(it) {
if (!alive || !it) return null;
if (fronts.has(it.id)) return fronts.get(it.id) || null;
const url = await resolveFront(it);
if (!alive) return null;
fronts.set(it.id, url || null);
return url || null;
}

function paintFront(it, url, m) {
/* У двойной обложки красим ПЕРЕДНИЙ слот, не весь контейнер. */
const sel = (m === 'artists' && it.merged)
? `[data-cfront="${CSS.escape(it.id)}"]`
: `[data-ccover="${CSS.escape(it.id)}"]`;
const el = grid.querySelector(sel);
if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
}

/** Догрузить обложки видимой сетки (пропускает уже известные). */
function paint(items) {
if (!alive) return;
const mine = ++token;
pool.clear();
const m = getMode();
for (const it of (items || [])) {
if (!fronts.has(it.id)) {
pool.push(
() => resolveFront(it),
url => {
if (!alive || mine !== token) return;
fronts.set(it.id, url || null);
if (url) paintFront(it, url, m);
}
);
}
if (m === 'artists' && it.merged && !backs.has(it.id)) {
pool.push(
() => resolveBack(it),
url => {
if (!alive || mine !== token) return;
backs.set(it.id, url || null);
if (!url) return;
const el = grid.querySelector(`[data-cback="${CSS.escape(it.id)}"]`);
if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
}
);
}
}
}

return {
urlFor,
backFor,
resolve,
paint,
/* Объединение/разъединение профилей: задние аватары могли смениться. */
invalidateBacks() { backs.clear(); },
clear() { pool.clear(); },
destroy() {
alive = false;
token++;
pool.clear();
fronts.clear();
backs.clear();
},
};
}
export default { createCardCovers };