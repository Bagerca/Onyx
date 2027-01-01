// js/services/audio/loudness.js
/* ============================================================
ONYX · Воспринимаемая громкость — BS.1770-4 / EBU R128 (чистая).
ЗАЧЕМ: прежняя метрика — плоский RMS канала 0 по голове файла.
Она не знает ни о частотной чувствительности слуха, ни о паузах,
ни о втором канале, а окно измерения зависело от битрейта
(768 КБ MP3 128 ≈ 49 с, FLAC ≈ 7 с). Отсюда «нормализация
наполовину»: громкий трек с тихим интро получал gain ≈ 1.

Здесь ровно то, что делают ReplayGain 2.0 / Spotify / YouTube:
· K-weighting: полочный фильтр (+4 dB выше ~1.7 кГц) + ФВЧ 38 Гц.
  Коэффициенты выводятся билinear-преобразованием под ЛЮБУЮ
  частоту дискретизации (формулы libebur128) — 8/12/44.1/48 кГц;
· блоки 400 мс с шагом 100 мс (суб-блоки 100 мс, кольцо из 4);
· взвешенная сумма каналов (L/R=1, тыловые=1.41, LFE=0);
· двойной гейт: абсолютный −70 LUFS, затем относительный −10 LU
  → тишина, паузы и тихие интро НЕ занижают integrated LUFS;
· пик: sample-peak + интерполированный (4×) пик по кандидатам.

ВАЖНО ПРО ПИК: скан идёт на пониженной частоте (см. loudnessScan),
поэтому пик — BAND-LIMITED, а не истинный межсэмпловый пик
оригинала. Поле peakKind='band' честно это помечает, а политика
gain берёт запас PEAK_CEIL=0.89 (−1 dBTP) вместо 0.98 и страхуется
лимитером. Пик считается по СЫРОМУ сигналу (до K-weighting),
иначе полка +4 dB завысила бы его.

Модуль чистый: ни DOM, ни Store, ни I/O. Память плоская — хранятся
только суммы суб-блоков и список энергий блоков (числа).
============================================================ */

export const BLOCK_MS = 400;
export const HOP_MS = 100;
export const ABS_GATE = -70;   // LUFS, абсолютный гейт
export const REL_GATE = -10;   // LU, относительный гейт
const SUB_BLOCKS = BLOCK_MS / HOP_MS;

/** Коэффициенты K-weighting под частоту (libebur128, bilinear). */
export function kWeighting(sampleRate) {
  const rate = Math.max(1000, Number(sampleRate) || 48000);
  // Полочный фильтр ВЧ.
  let f0 = 1681.974450955533;
  const G = 3.99984385397334;
  let Q = 0.7071752369554196;
  let K = Math.tan(Math.PI * f0 / rate);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const shelf = {
    b0: (Vh + Vb * K / Q + K * K) / a0,
    b1: 2 * (K * K - Vh) / a0,
    b2: (Vh - Vb * K / Q + K * K) / a0,
    a1: 2 * (K * K - 1) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  // ФВЧ.
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan(Math.PI * f0 / rate);
  a0 = 1 + K / Q + K * K;
  const hpf = {
    b0: 1, b1: -2, b2: 1,
    a1: 2 * (K * K - 1) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  return [shelf, hpf];
}

/** Веса каналов BS.1770: LFE не звучит, тыловые +1.5 dB. */
function channelWeights(n) {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = i === 3 ? 0 : (i === 4 || i === 5 ? 1.41 : 1);
  return w;
}

const loudnessOf = z => (z > 1e-12 ? -0.691 + 10 * Math.log10(z) : -Infinity);

/** Кубическая интерполяция (Catmull-Rom) между p1 и p2. */
function cubicAt(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * ((2 * p1) + (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/**
 * Потоковый измеритель. push(чанк) → finish().
 * @param {{sampleRate:number, channels:number}} o
 */
export function createLoudnessMeter({ sampleRate, channels }) {
  const rate = Math.max(1000, Number(sampleRate) || 48000);
  const ch = Math.max(1, Number(channels) || 1);
  const coeff = kWeighting(rate);
  const weights = channelWeights(ch);
  const hop = Math.max(1, Math.round(rate * HOP_MS / 1000));

  /* Состояния двух биквадов на канал (Transposed DF-II). */
  const st = Array.from({ length: ch }, () => [{ z1: 0, z2: 0 }, { z1: 0, z2: 0 }]);
  const sub = new Float64Array(ch);                       // текущий суб-блок
  const ring = Array.from({ length: SUB_BLOCKS }, () => new Float64Array(ch));
  let ringIdx = 0, filled = 0, inSub = 0;
  const blocks = [];                                      // энергии 400-мс блоков

  let samplePeak = 0, interpPeak = 0, samples = 0;

  function closeSub() {
    const slot = ring[ringIdx];
    for (let c = 0; c < ch; c++) { slot[c] = sub[c]; sub[c] = 0; }
    ringIdx = (ringIdx + 1) % SUB_BLOCKS;
    if (filled < SUB_BLOCKS) filled++;
    if (filled === SUB_BLOCKS) {
      let z = 0;
      for (let k = 0; k < SUB_BLOCKS; k++) {
        const r = ring[k];
        for (let c = 0; c < ch; c++) z += r[c] * weights[c];
      }
      blocks.push(z / (hop * SUB_BLOCKS));
    }
  }

  /** Пик по сырым сэмплам: sample-peak + 4× интерполяция у кандидатов. */
  function peaks(data, len) {
    let chunkMax = 0;
    for (let i = 0; i < len; i++) {
      const a = Math.abs(data[i]);
      if (a > chunkMax) chunkMax = a;
    }
    if (chunkMax > samplePeak) samplePeak = chunkMax;
    /* Кандидаты — только громкие места: интерполяция ограничена. */
    const floor = Math.max(chunkMax * 0.6, samplePeak * 0.5);
    if (!(floor > 0.02)) return;
    let budget = 256;
    for (let i = 2; i < len - 3 && budget > 0; i++) {
      const v = data[i];
      if (Math.abs(v) < floor) continue;
      const p0 = data[i - 1], p1 = data[i], p2 = data[i + 1], p3 = data[i + 2];
      for (const t of [0.25, 0.5, 0.75]) {
        const a = Math.abs(cubicAt(p0, p1, p2, p3, t));
        if (a > interpPeak) interpPeak = a;
      }
      budget--;
    }
  }

  return {
    /** @param {Float32Array[]} chunk по одному массиву на канал */
    push(chunk) {
      const len = chunk && chunk[0] ? chunk[0].length : 0;
      if (!len) return;
      for (let c = 0; c < ch; c++) if (chunk[c]) peaks(chunk[c], len);
      const s1 = coeff[0], s2 = coeff[1];
      for (let i = 0; i < len; i++) {
        for (let c = 0; c < ch; c++) {
          const data = chunk[c];
          if (!data) continue;
          const x = data[i];
          const a = st[c][0], b = st[c][1];
          const y1 = s1.b0 * x + a.z1;
          a.z1 = s1.b1 * x - s1.a1 * y1 + a.z2;
          a.z2 = s1.b2 * x - s1.a2 * y1;
          const y = s2.b0 * y1 + b.z1;
          b.z1 = s2.b1 * y1 - s2.a1 * y + b.z2;
          b.z2 = s2.b2 * y1 - s2.a2 * y;
          sub[c] += y * y;
        }
        samples++;
        if (++inSub >= hop) { inSub = 0; closeSub(); }
      }
    },

    /** Итог: integrated LUFS (гейтинг) + пик. null — измерить не удалось. */
    finish() {
      if (inSub > 0) {
        /* Хвост короче суб-блока: добираем нулями до полного хопа. */
        for (let c = 0; c < ch; c++) sub[c] *= hop / Math.max(1, inSub);
        inSub = 0;
        closeSub();
      }
      const peak = Math.max(samplePeak, interpPeak);
      if (!blocks.length || !(samples > 0)) {
        return { lufs: null, truePeak: peak || null, samplePeak: samplePeak || null, peakKind: 'band', blocks: 0, gated: 0, sampleRate: rate, channels: ch };
      }
      const abs = blocks.filter(z => loudnessOf(z) > ABS_GATE);
      if (!abs.length) {
        return { lufs: null, truePeak: peak || null, samplePeak: samplePeak || null, peakKind: 'band', blocks: blocks.length, gated: 0, sampleRate: rate, channels: ch };
      }
      const meanAbs = abs.reduce((s, z) => s + z, 0) / abs.length;
      const rel = loudnessOf(meanAbs) + REL_GATE;
      const gated = abs.filter(z => loudnessOf(z) > rel);
      const use = gated.length ? gated : abs;
      const mean = use.reduce((s, z) => s + z, 0) / use.length;
      const lufs = loudnessOf(mean);
      return {
        lufs: Number.isFinite(lufs) ? Math.max(-70, Math.min(6, lufs)) : null,
        truePeak: peak > 0 ? Math.min(4, peak) : null,
        samplePeak: samplePeak > 0 ? samplePeak : null,
        peakKind: 'band',
        blocks: blocks.length,
        gated: use.length,
        sampleRate: rate,
        channels: ch,
        duration: samples / rate,
      };
    },
  };
}

/**
 * Самопроверка (dev): синус 1 кГц −23 dBFS RMS в одном канале
 * обязан читаться примерно как −23 LUFS (K-weighting на 1 кГц
 * даёт доли dB). Вызов: __ONYX_LOUDNESS__.selfTest().
 */
export function selfTest({ rate = 48000, seconds = 3, targetDb = -23 } = {}) {
  const meter = createLoudnessMeter({ sampleRate: rate, channels: 1 });
  const amp = Math.pow(10, targetDb / 20) * Math.SQRT2;
  const total = Math.round(rate * seconds);
  const CH = 4800;
  let phase = 0;
  const step = 2 * Math.PI * 1000 / rate;
  for (let off = 0; off < total; off += CH) {
    const n = Math.min(CH, total - off);
    const buf = new Float32Array(n);
    for (let i = 0; i < n; i++) { buf[i] = amp * Math.sin(phase); phase += step; }
    meter.push([buf]);
  }
  const res = meter.finish();
  const ok = res.lufs != null && Math.abs(res.lufs - targetDb) < 1.2;
  console.log(`[Loudness] самопроверка: ${res.lufs == null ? 'null' : res.lufs.toFixed(2)} LUFS (цель ${targetDb}) → ${ok ? 'OK' : 'ПРОВЕРИТЬ'}`);
  return { ...res, ok };
}

try { window.__ONYX_LOUDNESS__ = { selfTest, kWeighting, createLoudnessMeter }; } catch (_) { /* noop */ }

// TODO: Future Enhancement — album-gain (общий уровень пластинки)
// поверх тех же блоков; сайдкар onyx-loudness.json для переноса.
export default { createLoudnessMeter, kWeighting, selfTest, BLOCK_MS, HOP_MS, ABS_GATE, REL_GATE };