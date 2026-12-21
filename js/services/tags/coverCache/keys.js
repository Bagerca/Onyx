// js/services/tags/coverCache/keys.js
/* ============================================================
ONYX · Ключи обложек — ЕДИНЫЙ источник правила (чистый модуль).
Выделено из tags/coverCache.js (14 КБ, шесть обязанностей).
Здесь только строковые ключи и версия, никаких состояний и I/O.
Правила прежние, ДОСЛОВНО:
· ключ = id:mtime:v5 — правка файла на диске меняет ключ, поэтому
  рескан попадает в ту же запись, а не переизвлекает обложку;
· newKey() тоже от mtime (не Date.now()) — иначе коммит редактора
  и последующий рескан расходились по ключам;
· READABLE_VERSIONS = только v5: записи v4 (300px) считаются
  невалидными и пересоздаются в 512 автоматически;
· HI-ключ = 'hi:' + SD-ключ (оригинал рядом с превью);
· usable() — защита от мусорных/гигантских ключей (<512 символов).
Потребители: urls.js, blobs.js и фасад coverCache.js.
============================================================ */

export const COVER_KEY_VERSION = 'v5';

/* Читаем ТОЛЬКО текущую версию: v4 (300px) подлежит переизвлечению. */
const READABLE_VERSIONS = new Set(['v5']);

export function coverKeyOf(track, mtime = null) {
  if (!track || typeof track.id !== 'string') return null;
  const stamp = mtime != null ? mtime : (track.mtime || 0);
  return `${track.id}:${stamp}:${COVER_KEY_VERSION}`;
}

/**
 * Ключ после записи файла. СТРОГО от mtime записанного файла —
 * иначе рескан не найдёт кэш и переизвлечёт обложку заново.
 * Вызывающий обязан передать трек с УЖЕ обновлённым mtime.
 */
export function newKey(track) {
  return coverKeyOf(track);
}

export function fallbackKey(track) {
  if (!track || typeof track.id !== 'string') return null;
  return `${track.id}:auto:${COVER_KEY_VERSION}`;
}

export function isFreshCoverKey(key) {
  if (typeof key !== 'string' || !key) return false;
  return READABLE_VERSIONS.has(key.slice(key.lastIndexOf(':') + 1));
}

export function usable(key) {
  return typeof key === 'string' && key.length > 0 && key.length < 512;
}

/** Трек → ключ (с необязательным mtime), строка → она сама. */
export function normalizeKey(trackOrKey, mtime = null) {
  if (typeof trackOrKey === 'string') return trackOrKey || null;
  if (trackOrKey && typeof trackOrKey === 'object') return coverKeyOf(trackOrKey, mtime);
  return null;
}

/** Уже готовый coverKey из трека или строки (без построения нового). */
export function keyFrom(trackOrKey) {
  if (typeof trackOrKey === 'string') return usable(trackOrKey) ? trackOrKey : null;
  if (trackOrKey && typeof trackOrKey.coverKey === 'string' && usable(trackOrKey.coverKey)) return trackOrKey.coverKey;
  return null;
}

export function hiKeyOf(trackOrKey) {
  const key = keyFrom(trackOrKey);
  return key ? 'hi:' + key : null;
}

export default {
  COVER_KEY_VERSION, coverKeyOf, newKey, fallbackKey,
  isFreshCoverKey, usable, normalizeKey, keyFrom, hiKeyOf,
};