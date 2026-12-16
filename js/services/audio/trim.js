// js/services/audio/trim.js
/* ============================================================
ONYX · Обрезка. Точный режим: -ss/-to ПОСЛЕ -i (по сэмплам).
core.run() возвращает {ok,bytes|reason} и НЕ бросает:
· cancelled  → наружу Error('cancelled') с code, БЕЗ fallback;
· отказы движка → честный WAV-fallback;
· tooLarge   → Error с code='tooLarge'.
format='source' сохраняет контейнер оригинала.
============================================================ */
import core from './ffmpegCore.js';
import { trimWav } from './wavFallback.js';
import { audit } from '../../utils/audit.js';

const CODECS = {
  mp3: ['libmp3lame', '-q:a', '0'],
  wav: ['pcm_s16le'],
  ogg: ['libvorbis', '-q:a', '6'],
  flac: ['flac'],
  m4a: ['aac', '-b:a', '256k'],
};

const FALLBACK_REASONS = new Set([
  'ffmpegAssetsMissing', 'ffmpegLoadFailed', 'ffmpegLoadTimeout',
  'ffmpegClassMissing', 'ffmpegCrash', 'ffmpegExecTimeout', 'ffmpegEmpty', 'ffmpegStalled',
]);

function coded(reason, detail) {
  const e = new Error(reason);
  e.code = reason;
  e.reason = reason;
  if (detail) e.detail = detail;
  return e;
}

/**
 * {bytes, ext, start, end, format, onProgress} → {bytes, ext, fallback?}
 * Бросает Error с .code при провале или отмене.
 */
export async function trim({ bytes, ext, start, end, format, onProgress }) {
  if (!(bytes instanceof Uint8Array) || !bytes.length) throw coded('readEmpty', 'Пустой источник');
  if (!(end > start)) throw coded('emptyRegion', 'Пустой фрагмент');
  if (bytes.length > core.MAX_BYTES) throw coded('tooLarge');

  const srcExt = String(ext || 'mp3').toLowerCase();
  const outExt = CODECS[format] ? format : (CODECS[srcExt] ? srcExt : 'mp3');
  const inName = 'in.' + srcExt;
  const outName = 'out.' + outExt;
  audit('trim.start', { ext: srcExt, outExt, start: +start.toFixed(2), end: +end.toFixed(2), size: bytes.length });

  const fallback = async (why) => {
    console.warn('[Trim] FFmpeg недоступен (' + why + ') — WAV fallback');
    audit('trim.fallback', { why });
    const r = await trimWav({ bytes, start, end, onProgress });
    audit('trim.ok', { outExt: r.ext, size: r.bytes.length, fallback: true });
    return r;
  };

  try {
    const args = ['-i', inName, '-ss', String(start), '-to', String(end),
      '-map', '0:a', '-c:a', ...CODECS[outExt], '-y', outName];
    const out = await core.run({ inputs: [{ name: inName, data: bytes }], args, outName, onProgress });

    if (!out || out.ok === false) {
      const reason = (out && out.reason) || 'ffmpegFailed';
      if (reason === 'cancelled') { audit('trim.cancel', {}); throw coded('cancelled'); }
      if (FALLBACK_REASONS.has(reason)) return fallback(reason);
      throw coded(reason, out && out.detail);
    }
    if (!(out.bytes instanceof Uint8Array) || !out.bytes.length) return fallback('emptyResult');

    audit('trim.ok', { outExt, size: out.bytes.length });
    console.log('[Trim] готово:', outName, out.bytes.byteLength, 'Б');
    return { bytes: out.bytes, ext: outExt };
  } catch (e) {
    const code = String((e && (e.code || e.reason)) || (e && e.message) || e);
    if (code === 'cancelled') { console.log('[Trim] отменено'); throw e; }
    if (FALLBACK_REASONS.has(code) || /FFmpeg недоступен|загрузить/i.test(code)) return fallback(code);
    console.error('[Trim] провал:', code);
    audit('trim.fail', { msg: code });
    throw e;
  }
}

/** Отмена текущей обрезки (и ожидающих в очереди задач ядра). */
export function cancel() { return core.cancel(); }

// TODO: Future Enhancement — режим «без перекодирования» (-c copy, по кадрам).
export default { trim, cancel };