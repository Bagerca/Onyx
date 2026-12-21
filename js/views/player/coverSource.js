// js/views/player/coverSource.js
/* ============================================================
ONYX · Источники картинки обложки: SD-превью и HI-оригинал.
Выделено из views/player/cover.js — здесь только ДАННЫЕ, ни DOM,
ни кроссфейда, ни ретраев. Оркестратор решает, что монтировать.
Правила прежние, ДОСЛОВНО:
· превью: ensureCover (гарантирует coverKey) → свежий ключ из
  Store → блоб из кэша → собственный objectURL; нет блоба —
  отданного сервисом URL (owned:false, отзывать НЕЛЬЗЯ);
· оригинал: ensureCoverHi → свежий ключ → getHiBlob → objectURL;
· cachedHi — дешёвая проба HI-кэша ДО ступени превью (именно она
  убирает «мыло на весь экран»: SD не показывается вовсе);
· adoptBlob — ЕДИНСТВЕННАЯ точка создания objectURL, поэтому
  revokeUrl/revokeIfOwned живут рядом и знают про owned.
Ключ субъекта = coverKey + ':sd' | ':hi' | ':url' — оркестратор
сравнивает его, чтобы не перемонтировать ту же картинку.
============================================================ */
import store from '../../store.js';
import tagService from '../../services/tagService.js';
import { getBlob, getHiBlob } from '../../services/tags/coverCache.js';

/** Единая точка: блоб → собственный objectURL. */
export function adoptBlob(blob, key) {
  return { url: URL.createObjectURL(blob), owned: true, key };
}

export function revokeUrl(url) {
  if (url) { try { URL.revokeObjectURL(url); } catch (_) { /* noop */ } }
}

/** Отзываем только то, что создали сами (URL сервиса принадлежит кэшу). */
export function revokeIfOwned(res) {
  if (res && res.owned) revokeUrl(res.url);
}

/** HI уже в кэше? Возвращает блоб БЕЗ создания URL (нет утечки при повторе). */
export async function resolveCachedHi(track) {
  if (!track) return null;
  const start = store.findTrack(track.id) || track;
  const key = typeof start.coverKey === 'string' ? start.coverKey : null;
  if (!key) return null;
  const blob = await getHiBlob(key);
  return blob ? { blob, key: key + ':hi' } : null;
}

/** Ступень 1: превью (мягкое ожидание оригинала). */
export async function resolvePreview(track) {
  let fresh = store.findTrack(track.id) || track;
  let direct = null;
  try { direct = await tagService.ensureCover(fresh); }
  catch (e) { console.warn('[PlayerCover] превью обложки:', track.name, e && e.message); }

  fresh = store.findTrack(track.id) || fresh;
  const key = typeof fresh.coverKey === 'string' ? fresh.coverKey
    : (typeof track.coverKey === 'string' ? track.coverKey : null);

  if (key) {
    const blob = await getBlob(key);
    if (blob) return adoptBlob(blob, key + ':sd');
  }
  if (direct) return { url: direct, owned: false, key: (key || direct) + ':url' };
  return { url: null, owned: false, key: null };
}

/** Ступень 2: оригинал из файла (без даунскейла). */
export async function resolveHi(track) {
  if (typeof tagService.ensureCoverHi !== 'function') return null;
  try { await tagService.ensureCoverHi(store.findTrack(track.id) || track); }
  catch (e) { console.warn('[PlayerCover] оригинал обложки недоступен:', e && e.message); return null; }

  const fresh = store.findTrack(track.id) || track;
  const key = typeof fresh.coverKey === 'string' ? fresh.coverKey : null;
  if (!key) return null;
  const blob = await getHiBlob(key);
  if (!blob) return null;
  return adoptBlob(blob, key + ':hi');
}

export default { adoptBlob, revokeUrl, revokeIfOwned, resolveCachedHi, resolvePreview, resolveHi };