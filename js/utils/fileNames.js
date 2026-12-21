// js/utils/fileNames.js
/* ============================================================
ONYX · Классификация имён файлов: аудио / картинки / расширения.
Выделено из utils/helpers.js (партия A) ДОСЛОВНО, вместе с
фиксом «ФАЙЛ НЕ ВИДНО В ПАПКЕ»: имена из загрузок содержат
невидимый мусор — ZERO WIDTH SPACE (U+200B), ZWNJ/ZWJ, BOM,
word-joiner, мягкий перенос, NBSP, хвостовые пробелы и точки,
полноширинные символы (｜ U+FF5C, ．ｍ４ａ). Прежний extOf брал
последний сегмент как есть: '.m4a​' → 'm4a​' → НЕ аудио → файл
молча пропускался сканом. Теперь:
· normalizeFileName — NFKC + вырезание форматирующих невидимок +
  схлопывание пробелов + срез хвостовых точек;
· extOf/isAudio/isImage/imageMime работают по НОРМАЛИЗОВАННОМУ
  имени (само имя файла и путь НЕ меняются — только классификация);
· audioExtFromMime — второй, независимый от имени путь опознания
  (file.type / SAF mime): '.m4a' без расширения больше не приговор;
· AUDIO_EXTS включает m4b/mp4/oga — те же контейнеры, что играют.
RegExp для \p{Cf} строится через new RegExp в try/catch: на старом
WebView без Unicode property escapes модуль не падает на парсинге.
ПОВЕДЕНИЕ 1:1. Модуль чистый: ничего не импортирует.
============================================================ */

export const AUDIO_EXTS = ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'm4b', 'mp4', 'oga'];
export const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'];

/* Невидимые форматирующие символы: ZWSP/ZWNJ/ZWJ, BOM, word-joiner,
   мягкий перенос, bidi-маркеры. \s в JS уже покрывает NBSP и прочие
   Unicode-пробелы, поэтому отдельный класс для них не нужен. */
let INVISIBLE_RE;
try { INVISIBLE_RE = new RegExp('[\\p{Cf}\\p{Zl}\\p{Zp}]', 'gu'); }
catch (_) { INVISIBLE_RE = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g; }

/**
 * Имя ДЛЯ КЛАССИФИКАЦИИ (не для записи на диск!).
 * NFKC сводит полноширинные формы к обычным, невидимки вырезаются,
 * пробелы схлопываются, хвостовые точки срезаются.
 */
export function normalizeFileName(name) {
  let s = String(name ?? '');
  try { s = s.normalize('NFKC'); } catch (_) { /* старый движок — без NFKC */ }
  s = s.replace(INVISIBLE_RE, '');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/\.+$/, '');
  return s;
}

export const extOf = name => (normalizeFileName(name).split('.').pop() || '').toLowerCase();
export const baseName = name => name.replace(/\.[^.]+$/, '');
export const isAudio = name => AUDIO_EXTS.includes(extOf(name));
export const isImage = name => IMAGE_EXTS.includes(extOf(name));

/** MIME картинки по расширению (loader.mimeFor знает только аудио). */
export function imageMime(name) {
  return {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
    webp: 'image/webp', bmp: 'image/bmp', gif: 'image/gif',
  }[extOf(name)] || 'image/jpeg';
}

/* Второй путь опознания аудио — по MIME, независимо от имени.
   null = не аудио (или контейнер, который мы не умеем играть). */
const AUDIO_MIME = {
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mpeg3': 'mp3',
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/vnd.wave': 'wav',
  'audio/ogg': 'ogg', 'audio/oga': 'ogg', 'application/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/flac': 'flac', 'audio/x-flac': 'flac',
  'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/aac': 'aac', 'audio/aacp': 'aac',
  'audio/mp4a-latm': 'm4a',
};

export function audioExtFromMime(mime) {
  const m = String(mime || '').toLowerCase().split(';')[0].trim();
  return AUDIO_MIME[m] || null;
}

/** Расширение трека: поле ext → из имени (≤5 символов) → 'mp3'. */
export function trackExt(track) {
  const fromName = extOf((track && track.name) || '');
  const guess = fromName && fromName.length <= 5 ? fromName : '';
  return String((track && track.ext) || guess || 'mp3').toLowerCase();
}

/** Гарантирует расширение у имени файла (регистронезависимо). */
export function ensureExt(name, ext) {
  const clean = String(name || '').trim() || 'track';
  const e = String(ext || 'mp3').toLowerCase();
  return clean.toLowerCase().endsWith('.' + e) ? clean : clean + '.' + e;
}

export default {
  AUDIO_EXTS, IMAGE_EXTS, normalizeFileName, extOf, baseName,
  isAudio, isImage, imageMime, audioExtFromMime, trackExt, ensureExt,
};