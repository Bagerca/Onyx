// js/services/audio/decodeProbe.js
/* ============================================================
ONYX · Декодирование для анализа (нормализация + профиль спектра).
ПРОБЛЕМА: голова файла (768 КБ) декодируется не всегда. У m4a/mp4
без faststart атом moov лежит в конце — decodeAudioData на обрезке
падает с «Unable to decode audio data», и трек молча оставался без
нормализации и без профиля спектра.
РЕШЕНИЕ:
· дешёвый скан top-level боксов MP4: если mdat идёт раньше moov,
голову не декодируем вообще — сразу читаем файл целиком;
· если голова не декодировалась — один повтор на полном файле;
· если файл и так меньше головы — повтора нет;
· лимит размера общий для обоих потребителей.
AudioContext закрывается сразу, AudioBuffer переживает закрытие.
УНИФИКАЦИЯ: локальный extOfTrack → helpers.trackExt (для MP4-проверки
результат идентичен: неизвестное расширение не входит в MP4_EXTS).
============================================================ */
import fileService from '../fileService.js';
import { trackExt } from '../../utils/helpers.js';

export const HEAD_BYTES = 768 * 1024;
export const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const MP4_EXTS = new Set(['m4a', 'mp4', 'm4b', 'aac']);

function toArrayBuffer(bytes) {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

async function decode(bytes) {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  const ctx = new AC();
  try {
    return await ctx.decodeAudioData(toArrayBuffer(bytes));
  } finally {
    try { await ctx.close(); } catch (_) { /* noop */ }
  }
}

/**
 * true  — moov найден внутри головы (декодировать можно);
 * false — moov дальше (mdat впереди или боксы не поместились).
 */
function moovInHead(bytes) {
  try {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let p = 0;
    while (p + 8 <= bytes.length) {
      const size = dv.getUint32(p);
      const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
      if (type === 'moov') return true;
      if (type === 'mdat') return false;   // данные раньше метаданных
      if (size === 1) return false;        // 64-битный размер — дальше не идём
      if (size < 8) return false;
      p += size;
    }
  } catch (_) { /* повреждённый контейнер — решит декодер */ }
  return false;
}

/**
 * { buffer: AudioBuffer, source: 'head'|'full' } | null.
 * Никогда не бросает: отказ = честный null, вызывающий кэширует его.
 */
export async function decodeForAnalysis(track, {
  label = 'Audio',
  headBytes = HEAD_BYTES,
  maxBytes = MAX_SOURCE_BYTES,
} = {}) {
  if (!track) return null;
  if (track.size && track.size > maxBytes) {
    console.log(`[${label}] файл крупный (${Math.round(track.size / 1048576)} МБ), анализ пропущен:`, track.name);
    return null;
  }
  let head = null;
  try {
    head = await fileService.readBytes(track, { head: headBytes });
  } catch (e) {
    console.warn(`[${label}] голова не прочитана:`, track.name, e && e.message);
    return null;
  }
  if (!head || !head.length) return null;
  const wholeFile = !!(track.size && track.size <= head.length);
  const mp4 = MP4_EXTS.has(trackExt(track));
  const headWorth = !mp4 || wholeFile || moovInHead(head);
  if (headWorth) {
    try {
      const buf = await decode(head);
      if (buf) return { buffer: buf, source: wholeFile ? 'full' : 'head' };
    } catch (e) {
      if (wholeFile) {
        console.warn(`[${label}] файл не декодируется:`, track.name, e && e.message);
        head = null;
        return null;
      }
      console.log(`[${label}] голова не декодировалась (${e && e.message}) — читаю целиком:`, track.name);
    }
  } else {
    console.log(`[${label}] moov за пределами головы — читаю целиком:`, track.name);
  }
  head = null;
  if (wholeFile) return null;
  let full = null;
  try {
    full = await fileService.readBytes(track);
  } catch (e) {
    console.warn(`[${label}] файл не прочитан:`, track.name, e && e.message);
    return null;
  }
  if (!full || !full.length) return null;
  try {
    const buf = await decode(full);
    return buf ? { buffer: buf, source: 'full' } : null;
  } catch (e) {
    console.warn(`[${label}] декодирование не удалось:`, track.name, e && e.message);
    return null;
  } finally {
    full = null;
  }
}

// TODO: Future Enhancement — OfflineAudioContext + downsampling для ускорения RMS.
export default { decodeForAnalysis, HEAD_BYTES, MAX_SOURCE_BYTES };