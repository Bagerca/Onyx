// js/services/tags/coverCache/urls.js
/* ============================================================
ONYX · objectURL обложек: два LRU (SD и HI) + отложенный revoke.
Выделено из tags/coverCache.js. Здесь только память браузера:
создание/поиск/вытеснение blob-URL, IndexedDB не трогается.
Гарантии прежние, ДОСЛОВНО:
· лимиты по тиру устройства: SD 220/420/800, HI 4/8/12;
· вытесненный URL НЕ отзывается мгновенно — grace 60 с, чтобы
  ленивая <img> успела дочитать картинку (иначе ERR_FILE_NOT_FOUND);
· повторное использование отменяет отложенный revoke и делает
  LRU-touch (запись переезжает в конец Map);
· вытеснение никогда не выбрасывает только что добавленный ключ;
· bust(key) снимает SD и производный HI, bustHi — только HI.
HI-попадание делает лишь touch (без cancelRevoke) — как в исходнике.
Потребитель: blobs.js (и фасад для pushUrl/urlFor/bust/bustHi).
============================================================ */
import perf from '../../../utils/perf.js';
import { usable, hiKeyOf } from './keys.js';

const REVOKE_GRACE_MS = 60000;

const urlCache = new Map();   // SD-ключ → objectURL
const hiUrls = new Map();     // HI-ключ → objectURL
const reviving = new Map();   // url → timer отложенного revoke

function revokeLater(url) {
  if (!url || typeof url !== 'string' || !url.startsWith('blob:')) return;
  if (reviving.has(url)) return;
  const timer = setTimeout(() => {
    reviving.delete(url);
    try { URL.revokeObjectURL(url); } catch (_) { /* noop */ }
  }, REVOKE_GRACE_MS);
  reviving.set(url, timer);
}

function cancelRevoke(url) {
  const timer = reviving.get(url);
  if (timer) { clearTimeout(timer); reviving.delete(url); }
}

function touchKey(map, key) {
  const v = map.get(key);
  if (v === undefined) return;
  map.delete(key);
  map.set(key, v);
}

function urlCap() {
  const tier = perf.getTier();
  return tier === 'low' ? 220 : tier === 'mid' ? 420 : 800;
}

function hiUrlCap() {
  const tier = perf.getTier();
  return tier === 'low' ? 4 : tier === 'mid' ? 8 : 12;
}

function pushInto(map, cap, key, url) {
  const prev = map.get(key);
  if (prev === url) { cancelRevoke(url); touchKey(map, key); return url; }
  if (prev) revokeLater(prev);
  cancelRevoke(url);
  map.set(key, url);
  while (map.size > cap) {
    const first = map.keys().next().value;
    if (first === key) break;
    const u = map.get(first);
    if (u) revokeLater(u);
    map.delete(first);
  }
  return url;
}

/* ---------- SD ---------- */
export function pushUrl(key, url) {
  if (!usable(key) || !url) return url;
  return pushInto(urlCache, urlCap(), key, url);
}

/** Попадание SD: отмена revoke + LRU-touch. null — нет в памяти. */
export function peekSd(key) {
  const hit = urlCache.get(key);
  if (!hit) return null;
  cancelRevoke(hit);
  touchKey(urlCache, key);
  return hit;
}

export function hasSd(key) { return urlCache.has(key); }

export function urlFor(key, blob) {
  if (!usable(key) || !blob) return null;
  const hit = peekSd(key);
  if (hit) return hit;
  return pushUrl(key, URL.createObjectURL(blob));
}

/* ---------- HI ---------- */
export function hasHi(hk) { return hiUrls.has(hk); }

/** Попадание HI: только LRU-touch (поведение исходного hiUrl). */
export function peekHi(hk) {
  if (!hiUrls.has(hk)) return null;
  touchKey(hiUrls, hk);
  return hiUrls.get(hk);
}

/** true — HI уже в памяти (и сделан touch). Для putCoverHi без force. */
export function touchHi(hk) {
  if (!hiUrls.has(hk)) return false;
  touchKey(hiUrls, hk);
  return true;
}

export function pushHi(hk, url) {
  return pushInto(hiUrls, hiUrlCap(), hk, url);
}

/* ---------- инвалидация ---------- */
export function bustHi(trackOrKey) {
  const hk = hiKeyOf(trackOrKey);
  if (!hk) return;
  const u = hiUrls.get(hk);
  if (u) revokeLater(u);
  hiUrls.delete(hk);
}

export function bust(key) {
  if (!usable(key)) return;
  const u = urlCache.get(key);
  if (u) revokeLater(u);
  urlCache.delete(key);
  bustHi(key);
}

export function clearUrls() {
  for (const url of urlCache.values()) revokeLater(url);
  for (const url of hiUrls.values()) revokeLater(url);
  urlCache.clear();
  hiUrls.clear();
}

export function stats() {
  return {
    sd: urlCache.size,
    hi: hiUrls.size,
    pendingRevoke: reviving.size,
    cap: urlCap(),
    hiCap: hiUrlCap(),
  };
}

export default {
  pushUrl, peekSd, hasSd, urlFor,
  hasHi, peekHi, touchHi, pushHi,
  bust, bustHi, clearUrls, stats,
};