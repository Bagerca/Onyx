// js/components/coverPulse/motion.js
/* ============================================================
ONYX · Хореография: признаки → визуальные параметры.
ПРУЖИНЫ (недодемпфированные, ζ≈0.5–0.7): удар даёт импульс
скорости → проскок → упругое затухание. Интегратор с подшагами
≤1/120 с устойчив при любом dt (фон, лаг кадра, 120 Гц экран).

ЧТО ИЗМЕНЕНО:
1) ПОКАЧИВАНИЕ УБРАНО. rotateZ обложки влево-вправо снят
   полностью: параметр sway, его сглаживание и кламп удалены.
   Осталось только «дыхание» scale и микро-подъём lift.
2) ВСПЫШКА НА КОНЧИКАХ. Добавлен отдельный быстрый канал
   flare (мгновенная атака, спад ~130 мс) — именно он рисует
   «сгусток энергии». Он НЕ пружина: пружина head раздувает
   голову плавно, а flare даёт резкий горячий пик. Сила берётся
   из beatStrength (не бинарная), поэтому вспышки идут часто,
   но разной мощности — слабые доли скромные, сильные бьют.
3) Волн по контуру стало больше (кап 4) и они ярче.

Все выходы ЖЁСТКО ограничены: пружинный проскок не имеет права
вылезти за safe-зону, зарезервированную в player-cover.css.
============================================================ */

import { saturate } from '../../services/pulseSignal.js';

const TAU = Math.PI * 2;
const SUB_DT = 1 / 120;
const WAVE_TRAVEL = 0.46;        // секунд от старта до кончика
const SCALE_CAP = 1.058;         // ≤ +5.8% — вписывается в --pv-safe
const LIFT_CAP = 3.0;            // px
const FLARE_TAU = 0.13;          // спад горячей вспышки
const FLARE_EPS = 0.004;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** Пружина с подшагами: устойчива при большом dt. */
export function createSpring(omega, zeta, initial) {
  let x = initial, v = 0;
  const w2 = omega * omega, c = 2 * zeta * omega;
  return {
    get value() { return x; },
    get velocity() { return v; },
    step(dt, target) {
      let left = dt;
      let guard = 0;
      while (left > 1e-6 && guard++ < 24) {
        const h = Math.min(SUB_DT, left);
        left -= h;
        v += (w2 * (target - x) - c * v) * h;
        x += v * h;
      }
    },
    impulse(dv) { v += dv; },
    reset(to) { x = to; v = 0; },
    settled(to, eps) { return Math.abs(x - to) < eps && Math.abs(v) < eps * 10; },
  };
}

export function createChoreography({ maxWaves = 4 } = {}) {
  const sweepL = createSpring(9, 0.62, 0);
  const sweepR = createSpring(9, 0.62, 0);
  const scale = createSpring(17, 0.50, 1);
  const lift = createSpring(15, 0.55, 0);
  const glow = createSpring(11, 0.70, 0);
  const rim = createSpring(14, 0.60, 0);
  const head = createSpring(13, 0.58, 1);
  let flare = 0, time = 0;
  const waves = [];
  let waveCap = maxWaves;

  /* Один и тот же объект наружу — без аллокаций на кадр. */
  const out = {
    lenLeft: 0, lenRight: 0,
    scale: 1, lift: 0,
    glow: 0, rim: 0, headFactor: 1, flare: 0,
    beat: 0, level: 0, bass: 0, tail: 0.06,
    waves,
  };

  function step(dt, f, gain, active) {
    time += dt;
    const g = gain;
    const B = saturate(f.bass * g);
    const M = saturate(f.mid * g);
    const T = saturate(f.treble * g);
    const L = saturate(f.level * g);
    const H = clamp(f.beat * g, 0, 1.3);

    const breath = active ? 0.035 * Math.sin(time * 0.85) * (1 - L) : 0;
    const danceL = active ? 0.05 * Math.sin(f.phase * TAU) * (0.3 + L) : 0;
    const danceR = active ? 0.05 * Math.sin((f.phase - 0.09) * TAU) * (0.3 + L) : 0;

    const base = active ? 0.10 + 0.60 * L : 0;
    const tL = clamp(base + 0.16 * B + 0.10 * H + danceL + breath, 0, 1);
    const tR = clamp(base + 0.12 * T + 0.08 * M + 0.10 * H + danceR + breath, 0, 1);

    if (active && f.beatEdge) {
      const k = clamp((f.beatStrength || 0.6) * g, 0.2, 1);
      sweepL.impulse(1.55 * k);
      sweepR.impulse(1.40 * k);
      scale.impulse(0.52 * k);
      lift.impulse(25 * k);
      rim.impulse(5.6 * k);
      head.impulse(9.0 * k);
      /* Горячий пик: даже слабый onset даёт заметную вспышку. */
      flare = Math.max(flare, 0.50 + 0.50 * k);
      if (waves.length < waveCap) waves.push({ p: 0, a: 0.50 + 0.50 * k });
    }
    flare *= Math.exp(-dt / FLARE_TAU);
    if (flare < FLARE_EPS) flare = 0;

    sweepL.step(dt, tL);
    sweepR.step(dt, tR);
    scale.step(dt, active ? 1 + 0.024 * B + 0.010 * L : 1);
    lift.step(dt, active ? 1.1 * B : 0);
    glow.step(dt, active ? clamp(0.14 + 0.50 * B + 0.22 * H, 0, 1) : 0);
    rim.step(dt, active ? clamp(0.05 + 0.18 * B + 0.12 * flare, 0, 1) : 0);
    head.step(dt, active ? 1 + 1.5 * H + 0.45 * B : 1);

    for (let i = waves.length - 1; i >= 0; i--) {
      waves[i].p += dt / WAVE_TRAVEL;
      if (waves[i].p >= 1) waves.splice(i, 1);
    }

    out.lenLeft = clamp(sweepL.value, 0, 1);
    out.lenRight = clamp(sweepR.value, 0, 1);
    out.scale = clamp(scale.value, 1, SCALE_CAP);
    out.lift = clamp(lift.value, 0, LIFT_CAP);
    out.glow = clamp(glow.value, 0, 1);
    out.rim = clamp(rim.value, 0, 1);
    out.headFactor = clamp(head.value, 0.8, 3.2);
    out.flare = clamp(flare, 0, 1);
    out.beat = H; out.level = L; out.bass = B;
    out.tail = clamp(0.07 + 0.09 * H + 0.05 * L + 0.06 * flare, 0.04, 0.26);
    return out;
  }

  function atRest() {
    return waves.length === 0
      && flare === 0
      && sweepL.settled(0, 0.003) && sweepR.settled(0, 0.003)
      && scale.settled(1, 0.0006) && lift.settled(0, 0.02)
      && glow.settled(0, 0.004) && rim.settled(0, 0.004)
      && head.settled(1, 0.01);
  }

  function reset() {
    sweepL.reset(0); sweepR.reset(0);
    scale.reset(1); lift.reset(0);
    glow.reset(0); rim.reset(0); head.reset(1);
    flare = 0; time = 0;
    waves.length = 0;
  }

  // TODO: Future Enhancement — асимметрия из настроек (левая от баса,
  // правая от верхов на 100%) и выбор «характера» танца.
  return {
    step,
    atRest,
    reset,
    setWaveCap(n) { waveCap = Math.max(1, n | 0); },
  };
}

export default { createSpring, createChoreography };