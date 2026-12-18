// js/services/pulseSignal.js
/* ============================================================
ONYX · Музыкальные признаки для визуализации (общий движок).
ОДИН источник для всех «живых» индикаторов приложения:
контурный пульс обложки (components/coverPulse.js) и пульсирующая
точка в строках списков (components/spectrum.js).

visualizerService отдаёт СЫРЫЕ полосы; этот сервис превращает
их в СОБЫТИЯ и РИТМ — то, чем рисуют профессиональные
визуализаторы (Milkdrop/projectM, AVS, butterchurn):
· AGC с ДЛИННЫМ окном (τ≈8 с) и запасом 1.30 — рабочая точка
  ~0.7, а не потолок: тихий и громкий мастеринг одинаково
  выразительны;
· beat-детектор по истории энергии за 1 с: порог C·среднее,
  где C растёт от дисперсии, плюс рефрактерный период и
  требование фронта. Три независимых пути к удару: энергия,
  спектральный поток (малый барабан/хэты почти не двигают бас),
  скачок нормализованного баса;
· огибающие на канал (бас/середина/верх/общий) с раздельными
  атакой и спадом — полиритм вместо одного «blob»;
· TEMPO PLL: медиана межбитовых интервалов → непрерывная фаза,
  подстраиваемая к ударам. Между битами фаза живёт сама —
  именно это читается как «танец», а не как реакция на кадр;
· soft-knee сатурация 1−e^(−1.55x) вместо clamp: значение
  подходит к потолку, но никогда в него не бьётся.

ГРОМКОСТЬ: «играет» ≠ «слышно». Нативный Visualizer снимает FFT
до регулятора громкости, а visualizerService при тишине
подставляет синтетическую сигнатуру. Поэтому вызывающий передаёт
active (playing && !muted && volume>0) и gain — масштаб энергии.

Сервис НЕ знает про DOM, Store и таймеры: потребитель вызывает
push(bands, dt, active, gain) каждый кадр и читает состояние.
============================================================ */

const SAMPLE_DT = 1 / 50;        // детектор работает на фиксированных 50 Гц
const HISTORY = 50;              // 1 секунда истории
const MIN_SAMPLES = 10;
const PEAK_TAU = 8;              // спад бегущего пика (AGC)
const PEAK_FLOOR = 0.10;
const HEADROOM = 1.30;           // запас: типичный уровень ≠ максимум
const BEAT_TAU = 0.18;           // спад импульса удара
const REFRACTORY = 0.13;         // рефрактерный период детектора
const BEAT_FLOOR = 0.03;
const FLUX_FLOOR = 0.035;
const RISE_FLOOR = 0.055;        // скачок нормализованного баса за сэмпл
const MIN_PERIOD = 0.40;         // 150 BPM
const MAX_PERIOD = 1.00;         // 60 BPM
const DEFAULT_PERIOD = 0.60;     // 100 BPM до первого удара
const TEMPO_TAU = 1.6;
const PHASE_SNAP = 0.28;
const CONF_TAU = 3.0;
const IV_MIN = 0.24, IV_MAX = 2.0;
const IV_KEEP = 8;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** Soft-knee: подходит к 1, но не достигает её. */
export function saturate(x) { return 1 - Math.exp(-1.55 * Math.max(0, x)); }

function approach(cur, target, tau, dt) {
  return cur + (target - cur) * (1 - Math.exp(-dt / Math.max(0.001, tau)));
}

function median(list) {
  const a = list.slice().sort((x, y) => x - y);
  const n = a.length;
  return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
}

function channel() { return { peak: PEAK_FLOOR, env: 0 }; }

/** AGC + огибающая с раздельными атакой/спадом. */
function feed(ch, raw, dt, attack, release) {
  ch.peak = Math.max(raw, ch.peak * Math.exp(-dt / PEAK_TAU), PEAK_FLOOR);
  const n = clamp(raw / (ch.peak * HEADROOM), 0, 1.6);
  ch.env = approach(ch.env, n, n > ch.env ? attack : release, dt);
  return n;
}

export function createPulseSignal() {
  const bass = channel(), mid = channel(), treble = channel(), level = channel();

  const hist = new Float32Array(HISTORY);
  let hIdx = 0, hCount = 0, prevSample = 0;

  const fluxHist = new Float32Array(HISTORY);
  let fIdx = 0, fCount = 0, prevFluxSample = 0;

  let sampleAcc = 0;
  const intervals = [];
  const prevRaw = new Float32Array(5);
  let prevBassN = 0;

  let t = 0, lastBeatAt = -10;
  let period = DEFAULT_PERIOD, targetPeriod = DEFAULT_PERIOD;
  let phase = 0, conf = 0;

  const state = {
    bass: 0, mid: 0, treble: 0, level: 0,
    beat: 0, beatEdge: false, beatStrength: 0, flux: 0,
    phase: 0, bpm: Math.round(60 / DEFAULT_PERIOD), confidence: 0,
  };

  function meanOf(buf, n) {
    let s = 0;
    for (let i = 0; i < n; i++) s += buf[i];
    return n ? s / n : 0;
  }

  function fireBeat(strength) {
    const k = clamp(strength, 0.22, 1);
    state.beat = Math.max(state.beat, k);
    state.beatStrength = k;
    state.beatEdge = true;
    const iv = t - lastBeatAt;
    lastBeatAt = t;
    conf = 1;
    if (iv > IV_MIN && iv < IV_MAX) {
      intervals.push(iv);
      if (intervals.length > IV_KEEP) intervals.shift();
      if (intervals.length >= 3) {
        let p = median(intervals);
        while (p < MIN_PERIOD) p *= 2;
        while (p > MAX_PERIOD) p /= 2;
        targetPeriod = clamp(p, MIN_PERIOD, MAX_PERIOD);
      }
    }
    /* PLL: подтягиваем фазу к ближайшей границе доли, не сбрасывая её —
       резкий сброс читался бы как рывок всей хореографии. */
    phase += PHASE_SNAP * (Math.round(phase) - phase);
  }

  /** Один сэмпл детектора: три независимых пути к удару. */
  function pushSample(e, fluxN, bassN) {
    hist[hIdx] = e;
    hIdx = (hIdx + 1) % HISTORY;
    if (hCount < HISTORY) hCount++;

    fluxHist[fIdx] = fluxN;
    fIdx = (fIdx + 1) % HISTORY;
    if (fCount < HISTORY) fCount++;

    const ready = hCount >= MIN_SAMPLES;
    const free = (t - lastBeatAt) > REFRACTORY;

    if (ready && free) {
      const avg = meanOf(hist, hCount);
      let v = 0;
      for (let i = 0; i < hCount; i++) { const d = hist[i] - avg; v += d * d; }
      v /= hCount;
      const cv = avg > 1e-4 ? v / (avg * avg) : 0;
      const C = clamp(1.06 + 0.34 * clamp(cv, 0, 1), 1.02, 1.34);

      const fAvg = meanOf(fluxHist, fCount);
      const rise = bassN - prevBassN;

      const byEnergy = e > C * avg && e > BEAT_FLOOR && e > prevSample;
      const byFlux = fluxN > Math.max(FLUX_FLOOR, fAvg * 1.55) && fluxN > prevFluxSample;
      const byRise = rise > RISE_FLOOR && e > BEAT_FLOOR;

      if (byEnergy || byFlux || byRise) {
        const excess = avg > 1e-4 ? clamp((e / (C * avg) - 1) * 2.2, 0, 1) : 0;
        const fluxPart = clamp((fluxN - fAvg) * 2.4, 0, 1);
        const risePart = clamp(rise * 6.5, 0, 1);
        fireBeat(0.28 + 0.72 * Math.max(excess, fluxPart * 0.9, risePart * 0.85));
      }
    }

    prevSample = e;
    prevFluxSample = fluxN;
    prevBassN = bassN;
  }

  /**
   * @param {number[]|null} bands сырые полосы (5), null = нет данных
   * @param {number} dt секунды с прошлого кадра
   * @param {boolean} active играет И слышно (не mute, громкость > 0)
   * @param {number} gain масштаб энергии от громкости (0…1)
   * @returns {Object} состояние (тот же объект, мутируется)
   */
  function push(bands, dt, active, gain = 1) {
    state.beatEdge = false;
    t += dt;

    const g = clamp(Number(gain) || 0, 0, 1);
    const live = !!active && g > 0;

    let rawBass = 0, rawMid = 0, rawTreble = 0, rawLevel = 0, flux = 0;
    if (live && bands && bands.length >= 5) {
      let ok = true;
      for (let i = 0; i < 5; i++) if (!Number.isFinite(bands[i])) { ok = false; break; }
      if (ok) {
        rawBass = (bands[0] * 0.82 + bands[1] * 0.18) * g;
        rawMid = (bands[1] * 0.35 + bands[2] * 0.45 + bands[3] * 0.20) * g;
        rawTreble = (bands[3] * 0.45 + bands[4] * 0.55) * g;
        rawLevel = (bands[0] * 0.40 + bands[1] * 0.24 + bands[2] * 0.20 + bands[3] * 0.11 + bands[4] * 0.05) * g;
        for (let i = 0; i < 5; i++) {
          flux += Math.max(0, bands[i] - prevRaw[i]);
          prevRaw[i] = bands[i];
        }
        flux *= g;
      }
    } else {
      prevRaw.fill(0);
    }

    const nBass = feed(bass, rawBass, dt, 0.028, 0.20);
    feed(mid, rawMid, dt, 0.035, 0.16);
    feed(treble, rawTreble, dt, 0.020, 0.12);
    feed(level, rawLevel, dt, 0.090, 0.40);

    const fluxN = clamp(flux * 0.6, 0, 1);

    if (live) {
      sampleAcc += dt;
      let guard = 0;
      while (sampleAcc >= SAMPLE_DT && guard++ < 8) {
        sampleAcc -= SAMPLE_DT;
        pushSample(rawBass, fluxN, nBass);
      }
      period = approach(period, targetPeriod, TEMPO_TAU, dt);
      phase += dt / period;
      phase -= Math.floor(phase);
    } else {
      /* Тишина: история обнуляется, чтобы при возврате звука
         детектор не выдал пачку ложных ударов на старом среднем. */
      sampleAcc = 0;
      prevSample = 0;
      prevFluxSample = 0;
      prevBassN = 0;
      if (hCount || fCount) {
        hist.fill(0); fluxHist.fill(0);
        hIdx = hCount = fIdx = fCount = 0;
      }
    }

    state.beat *= Math.exp(-dt / BEAT_TAU);
    conf *= Math.exp(-dt / CONF_TAU);

    state.bass = saturate(bass.env);
    state.mid = saturate(mid.env);
    state.treble = saturate(treble.env);
    state.level = saturate(level.env);
    state.flux = fluxN;
    state.phase = phase;
    state.bpm = Math.round(60 / period);
    state.confidence = clamp(conf, 0, 1);
    return state;
  }

  function reset() {
    hist.fill(0); fluxHist.fill(0);
    hIdx = hCount = fIdx = fCount = 0;
    prevSample = 0; prevFluxSample = 0; prevBassN = 0; sampleAcc = 0;
    intervals.length = 0;
    prevRaw.fill(0);
    for (const ch of [bass, mid, treble, level]) { ch.peak = PEAK_FLOOR; ch.env = 0; }
    t = 0; lastBeatAt = -10;
    period = targetPeriod = DEFAULT_PERIOD;
    phase = 0; conf = 0;
    state.bass = state.mid = state.treble = state.level = 0;
    state.beat = 0; state.beatEdge = false; state.beatStrength = 0; state.flux = 0;
    state.phase = 0; state.confidence = 0;
    state.bpm = Math.round(60 / DEFAULT_PERIOD);
  }

  // TODO: Future Enhancement — оценка BPM по автокорреляции огибающей
  // (устойчивее медианы на ломаных ритмах) и детект смены грува.
  return { push, reset, state };
}

export default { createPulseSignal, saturate };