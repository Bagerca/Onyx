// js/services/collections/covers.js
/* ============================================================
ONYX · Обложки и фон коллекций (альбом И профиль исполнителя).
Выделено из services/collectionService.js.
· coverUrl — кэшированный objectURL превью: своя обложка
  коллекции, иначе обложка трека-носителя (totals.coverTrack);
· backdropUrl — ЕДИНЫЙ конвейер плеера utils/backdrop.resolveBackdrop
  (запечённый blur 160px, кэш bd2:), своего запекания нет;
· setCoverFromFile — даунскейл 300 + ключ col:<id>:<ts>;
· invalidateCovers — сброс LRU objectURL (кнопка «Очистить кэш»).
URL принадлежат этому модулю (LRU 120) — потребители их НЕ ревокают.
ПОВЕДЕНИЕ НЕ МЕНЯЛОСЬ: ключи, лимит, порядок резолва и логи те же.
============================================================ */
import db from '../../utils/db.js';
import { downscaleImage } from '../../utils/helpers.js';
import { resolveBackdrop } from '../../utils/backdrop.js';
import tagService from '../tagService.js';
import { totals, update } from './crud.js';

const urlCache = new Map();   // coverKey → objectURL (обложки карточек/героя)

function pushUrl(key, url) {
  urlCache.set(key, url);
  if (urlCache.size > 120) {
    const first = urlCache.keys().next().value;
    const u = urlCache.get(first);
    if (u) { try { URL.revokeObjectURL(u); } catch (_) { /* noop */ } }
    urlCache.delete(first);
  }
}

/* Кэшированная обложка (альбом ИЛИ профиль — totals работает для обоих). */
export async function coverUrl(col) {
  if (!col) return null;
  let key = col.coverKey;
  if (!key) {
    const { coverTrack } = totals(col);
    if (!coverTrack) return null;
    const url = await tagService.ensureCover(coverTrack);
    if (!url) return null;
    key = coverTrack.coverKey;
    if (!key) return url;
  }
  if (urlCache.has(key)) return urlCache.get(key);
  try {
    const rec = await db.covers.get(key);
    if (!rec || !rec.blob) return null;
    const url = URL.createObjectURL(rec.blob);
    pushUrl(key, url);
    return url;
  } catch (e) { console.warn('[Collections] coverUrl', e); return null; }
}

/* Фон детали: ЕДИНЫЙ конвейер плеера (запечённый blur, кэш bd2:). */
export async function backdropUrl(col) {
  if (!col) return null;
  let key = col.coverKey || null;
  if (!key) {
    const { coverTrack } = totals(col);
    if (!coverTrack) return null;
    try { await tagService.ensureCover(coverTrack); }
    catch (e) { console.warn('[Collections] backdrop ensureCover', e && e.message); }
    key = coverTrack.coverKey || null;
  }
  if (!key) return null;
  return resolveBackdrop({
    key,
    load: async () => {
      const rec = await db.covers.get(key);
      return rec && rec.blob ? rec.blob : null;
    },
  });
}

export function invalidateCovers() {
  for (const u of urlCache.values()) if (u) { try { URL.revokeObjectURL(u); } catch (_) { /* noop */ } }
  urlCache.clear();
}

export async function setCoverFromFile(id, file) {
  const small = await downscaleImage(file, 300);
  const key = 'col:' + id + ':' + Date.now();
  await db.covers.put(key, small);
  return update(id, { coverKey: key });
}

export default { coverUrl, backdropUrl, invalidateCovers, setCoverFromFile };