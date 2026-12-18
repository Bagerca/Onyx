// js/services/tags/tagQueue.js
/* ============================================================
ONYX · Очередь чтения тегов при сканировании.
Батч = perf.caps().scanBatch, нативный getMetadataBatch одним
вызовом моста; патчи копятся тихо и публикуются раз в ~400 мс.
Отмена — токеном: старая очередь не пишет в Store после новой.
НОВОЕ (этап 2): РЕЕСТР ОЖИДАНИЯ.
Раньше очередь скана и ленивая догрузка видимых строк
(coverService.ensureCover) читали и парсили ОДИН И ТОТ ЖЕ файл
параллельно — двойной I/O, двойной парс, двойной putCover.
Теперь очередь публикует ids ожидающих и будит их ПОСЛЕ flush
(когда патч реально в Store). coverService ждёт и берёт готовое.
markTried ставится только на JS-разборе: нативный батч идёт без
картинок, и «обложки нет» из него не следует.
НОВОЕ (фикс «треки навсегда с именем файла»): каждый успешно
разобранный трек получает tagsOk:true (персистится вместе с
патчем). Трек, чьё чтение было отменено/упало, остаётся без
tagsOk — fileService.scan/rescan и boot-дозагрузка добирают его,
а не пропускают как «неизменённый». Во время очереди статус
скана = 'reading', чтобы баннер честно показывал «Чтение тегов»,
а не висел с именем файла без объяснения.
Аудит: одна агрегированная запись на очередь вместо сотен строк.
============================================================ */
import db from '../../utils/db.js';
import store from '../../store.js';
import perf from '../../utils/perf.js';
import { sleep } from '../../utils/helpers.js';
import { toast } from '../../components/modal.js';
import { t } from '../../utils/strings.js';
import { audit } from '../../utils/audit.js';
import { readNativeBatch, readOneJs, probeDuration } from './tagReader.js';
import { markTried } from './coverCache.js';
const PUBLISH_MS = 400;
const WAIT_TIMEOUT_MS = 25000;
let token = null;
let jsMode = false;                 // текущий батч читается JS-парсером (с картинками)
const queued = new Set();           // ids, которые очередь ещё не опубликовала
const waiters = new Map();          // id → [{ resolve, timer }]
function settle(id, ok) {
const list = waiters.get(id);
if (!list) return;
waiters.delete(id);
for (const w of list) {
clearTimeout(w.timer);
try { w.resolve(ok); } catch (_) { /* noop */ }
}
}
function settleAll(ok) {
for (const id of [...waiters.keys()]) settle(id, ok);
}
/** Этот трек сейчас в работе у очереди? */
export function isQueued(id) { return queued.has(id); }
/** Очередь сама достаёт обложки (JS-путь)? В native-батче — нет. */
export function handlesCovers() { return !!token && jsMode; }
export function queueInfo() {
return { active: !!token, queued: queued.size, waiters: waiters.size, jsMode };
}
/**
* Ждать публикации патча по треку. false = очередь отменена/таймаут.
* Никогда не бросает и не держит дольше timeoutMs.
*/
export function waitTrack(id, timeoutMs = WAIT_TIMEOUT_MS) {
if (!queued.has(id)) return Promise.resolve(false);
return new Promise(resolve => {
let list = waiters.get(id);
if (!list) { list = []; waiters.set(id, list); }
const w = { resolve, timer: 0 };
w.timer = setTimeout(() => {
const i = list.indexOf(w);
if (i >= 0) list.splice(i, 1);
if (!list.length) waiters.delete(id);
console.warn('[Tags] ожидание очереди истекло:', id);
resolve(false);
}, timeoutMs);
list.push(w);
});
}
export function stopQueue() {
if (token) {
token.cancelled = true;
token = null;
console.log('[Tags] очередь чтения отменена');
}
settleAll(false);
queued.clear();
jsMode = false;
}
export async function startQueue(tracks) {
stopQueue();
const list = Array.isArray(tracks) ? tracks : [];
if (!list.length) return 0;
const mine = { cancelled: false };
token = mine;
for (const tr of list) queued.add(tr.id);
/* Честный статус на время чтения тегов: баннер «Чтение тегов N/M». */
store.setScan({ status: 'reading', total: list.length, done: 0, error: null });
const batch = Math.max(6, perf.caps().scanBatch || 48);
const t0 = performance.now();
let done = 0, tagged = 0, covers = 0, pending = [], lastPublish = 0;
console.log('[Tags] очередь чтения:', list.length, 'файлов, батч', batch);
const flush = async (force = false) => {
if (!pending.length) return;
const now = performance.now();
if (!force && now - lastPublish < PUBLISH_MS) return;
const chunk = pending;
pending = [];
lastPublish = now;
store.patchTracks(chunk);
store.touchLibrary();
// Будим ожидающих ТОЛЬКО после публикации — иначе они полезут
// читать файл сами и мы вернём двойную работу.
for (const p of chunk) { queued.delete(p.id); settle(p.id, true); }
try {
const rows = chunk.map(p => {
const base = store.findTrack(p.id);
return base ? { ...base, ...p } : null;
}).filter(Boolean);
if (rows.length) await db.tracks.putMany(rows);
} catch (e) {
console.warn('[Tags] flush db:', e && e.message);
}
};
try {
for (let i = 0; i < list.length; i += batch) {
if (mine.cancelled) return tagged;
const slice = list.slice(i, i + batch);
let patches = null;
if (slice[0].source === 'native') patches = await readNativeBatch(slice);
jsMode = !patches;
if (!patches) {
patches = await Promise.all(slice.map(async tr => {
try {
const p = await readOneJs(tr);
if (p) {
tagged++;
markTried(tr.id); // файл разобран: обложка есть либо её точно нет
}
return p;
} catch (e) {
console.warn('[Tags] файл пропущен:', tr.name, e && (e.type || e.message));
return null;
}
}));
} else {
tagged += patches.filter(Boolean).length;
}
if (mine.cancelled) return tagged;
const results = await Promise.all(slice.map(async (tr, k) => {
const p = patches[k] || { id: tr.id };
/* Разбор завершился успешно → теги прочитаны (пустые тоже ок).
Отменённые/упавшие остаются без tagsOk и будут добраны ресканом. */
if (patches[k]) p.tagsOk = true;
if (p.coverKey) covers++;
if (!(p.duration > 0) && !(tr.duration > 0)) {
const dur = await probeDuration(tr);
if (dur > 0) p.duration = dur;
}
return p;
}));
if (mine.cancelled) return tagged;
for (const p of results) if (p) pending.push(p);
done += slice.length;
store.setScan({ done });
await flush();
await sleep(0);
}
await flush(true);
if (!mine.cancelled) {
store.setScan({ status: 'done' });
if (tagged) toast(t('toast.tagsDone', { n: tagged }), 'success');
const ms = Math.round(performance.now() - t0);
console.log(`[Tags] очередь завершена: ${tagged}/${list.length}, обложек ${covers}, ${ms} мс`);
audit('tags.queue.done', { total: list.length, tagged, covers, ms });
}
return tagged;
} catch (e) {
console.error('[Tags] очередь упала', e);
await flush(true).catch(() => {});
store.setScan({ status: 'error', error: String((e && e.message) || e) });
audit('tags.queue.fail', { msg: String((e && e.message) || e), done });
return tagged;
} finally {
settleAll(false);
queued.clear();
jsMode = false;
if (token === mine) token = null;
}
}
export default { startQueue, stopQueue, isQueued, waitTrack, handlesCovers, queueInfo };