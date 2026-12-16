// js/services/audio/wavFallback.js
/* ============================================================
   ONYX · Легковесный fallback обрезки без FFmpeg:
   Web Audio decode → срез → 16-bit PCM WAV. Честно помечается
   fallback:true — качество/формат меняются, пользователь видит.
   ============================================================ */

function encodeWav(buffer) {
  const numCh = buffer.numberOfChannels, sr = buffer.sampleRate;
  const len = buffer.length * numCh * 2;
  const out = new DataView(new ArrayBuffer(44 + len));
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); out.setUint32(4, 36 + len, true); ws(8, 'WAVE');
  ws(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true);
  out.setUint16(22, numCh, true); out.setUint32(24, sr, true);
  out.setUint32(28, sr * numCh * 2, true); out.setUint16(32, numCh * 2, true);
  out.setUint16(34, 16, true); ws(36, 'data'); out.setUint32(40, len, true);
  let o = 44;
  const chans = [];
  for (let c = 0; c < numCh; c++) chans.push(buffer.getChannelData(c));
  for (let i = 0; i < buffer.length; i++) {
    for (let c = 0; c < numCh; c++) {
      const v = Math.max(-1, Math.min(1, chans[c][i]));
      out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  }
  return new Uint8Array(out.buffer);
}

/** Обрезка декодированием. Только когда FFmpeg недоступен. */
export async function trimWav({ bytes, start, end, onProgress }) {
  console.log('[WavFallback] обрезка через Web Audio (FFmpeg недоступен)');
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) throw new Error('Web Audio недоступен');
  const ctx = new AC();
  try {
    if (onProgress) onProgress(0.05);
    const ab = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer : bytes.slice().buffer;
    const buffer = await ctx.decodeAudioData(ab);
    if (onProgress) onProgress(0.5);
    const sr = buffer.sampleRate;
    const s = Math.max(0, Math.floor(start * sr));
    const e = Math.min(buffer.length, Math.ceil(end * sr));
    if (e <= s) throw new Error('Пустой фрагмент');
    const sliced = ctx.createBuffer(buffer.numberOfChannels, e - s, sr);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      sliced.copyToChannel(buffer.getChannelData(c).subarray(s, e), c);
    }
    if (onProgress) onProgress(0.8);
    const out = encodeWav(sliced);
    if (onProgress) onProgress(1);
    return { bytes: out, ext: 'wav', fallback: true };
  } finally {
    try { await ctx.close(); } catch (_) { /* noop */ }
  }
}

// TODO: Future Enhancement — lamejs для MP3-fallback без WAV-раздувания.
export default { trimWav };