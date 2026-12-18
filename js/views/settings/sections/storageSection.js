// js/views/settings/sections/storageSection.js
/* ============================================================
ONYX · Секция «Хранилище»: статистика IndexedDB, очистка кэша.
ОПТИМИЗАЦИЯ: три count()-запроса к IndexedDB не чаще раза в секунду.
ФИКС СБРОСА: сброс библиотеки теперь удаляет и коллекции
(db.collections + store.collections) — раньше папки оставались.
НОВОЕ (адаптивная тема): сброс библиотеки чистит и кэш цветов
треков (RAM + kv-зеркало) через trackColorService.reset().
Файл onyx-colors.json в папке музыки НЕ удаляется — это данные
пользователя: следующий скан той же папки вернёт палитру.
«Очистить кэш обложек» цвета намеренно не трогает: auto-записи
привязаны к coverKey (тот же арт → тот же цвет), manual вечен.
============================================================ */
import store from '../../../store.js';
import db from '../../../utils/db.js';
import player from '../../../components/player.js';
import tagService from '../../../services/tagService.js';
import collectionService from '../../../services/collectionService.js';
import normalization from '../../../services/normalizationService.js';
import trackColorService from '../../../services/trackColorService.js';
import { sectionCard, infoRow, actionsRow } from '../../../components/controls.js';
import { debounce } from '../../../utils/helpers.js';
import { t, fmtNum } from '../../../utils/strings.js';
import { toast, confirmDialog } from '../../../components/modal.js';
export function create() {
const card = sectionCard(t('settings.storage'));
const tracks = infoRow({ name: t('settings.tracks') });
const covers = infoRow({ name: t('settings.covers') });
const cols = infoRow({ name: t('settings.collections') });
let alive = true, running = false, pending = false;
async function refreshStats() {
if (!alive) return;
if (running) { pending = true; return; }
running = true;
try {
const st = await db.stats();
if (!alive) return;
tracks.set(fmtNum(st.tracks));
covers.set(fmtNum(st.covers));
cols.set(fmtNum(st.collections));
} catch (e) { console.warn('[Settings] stats', e); }
finally {
running = false;
if (pending && alive) { pending = false; setTimeout(refreshStats, 1000); }
}
}
const refreshDebounced = debounce(refreshStats, 1000);
const actions = actionsRow([
{
icon: 'trash', label: t('settings.clearCovers'),
onClick: async () => {
await db.covers.clear();
tagService.invalidateCovers();
collectionService.invalidateCovers();
/* Цвета не сбрасываем: ключ auto-записи = coverKey, арт тот же. */
console.log('[Settings] кэш обложек очищен');
toast(t('settings.coversCleared'), 'success');
refreshStats();
}
},
{
icon: 'alert', label: t('settings.resetLibrary'), kind: 'danger',
onClick: async () => {
const ok = await confirmDialog({
title: t('settings.resetLibrary'), text: t('settings.resetConfirm'),
confirmLabel: t('common.delete'), danger: true
});
if (!ok) return;
player.stopAll();
await db.tracks.clear();
await db.covers.clear();
await db.profiles.clear();
await db.loudness.clear();
// ФИКС: коллекции — часть индекса библиотеки, сбрасываем вместе с ним.
await db.collections.clear();
await db.kv.set('source', null);
tagService.invalidateCovers();
collectionService.invalidateCovers();
normalization.reset();
/* Цвета треков: RAM + kv. Файл onyx-colors.json в папке музыки
остаётся — это данные пользователя, а не кэш приложения. */
try { await trackColorService.reset(); }
catch (e) { console.warn('[Settings] сброс кэша цветов:', e && e.message); }
store.setTracks([], null);
store.setCollections([]);
store.setScan({ status: 'idle', total: 0, done: 0, error: null });
console.log('[Settings] библиотека сброшена: индекс, обложки, профили, громкость, коллекции, цвета (RAM/kv)');
toast(t('settings.libraryReset'), 'success');
refreshStats();
}
}
]);
card.add(tracks, covers, cols, actions);
refreshStats();
const un = store.subscribe(['library', 'collections'], refreshDebounced,
s => [s.library.tracks, s.collections]);
return { el: card.el, destroy() { alive = false; un(); } };
}