// js/components/sliderTip.js
/* ============================================================
ONYX · ЕДИНАЯ технология «живого кончика» ползунка (slider tip).
Раньше она была написана ТРИЖДЫ и по-разному:
· css/components/shell.css   .mini-progress-head + .mph-*
  (хотбар, transform пишет JS каждый кадр);
· css/player-controls.css    .pv-seek-soft/carrier/trail/spill/
  halo/cap (перемотка, ездит на --pv-p);
· css/player-controls.css    .pv-vol-soft/carrier/cap (громкость —
  был ТОЛЬКО колпачок, без свечения вовсе).
Теперь разметка, геометрия и правило гейта живут здесь, а кожа —
в ОДНОМ месте: css/components/controls.css, блок .onyx-tip*.
Потребители только отображают свои переменные на канонические
(--tip-h/--tip-p/--tip-in/--tip-heat) и зовут update(f).

ФИКС «НА МАКСИМУМЕ ПРАВЫЙ КРАЙ КВАДРАТНЫЙ» (громкость и перемотка):
колпачок ехал translateX(p*100%) по ВСЕЙ ширине и на p=1 его центр
оказывался ровно на правой кромке. Клип мягкого слоя
(overflow:hidden, left/right = края дорожки) срезал ему правую
половину — оставался полудиск с плоской гранью, плюс сам колпачок
торчал выше/ниже пилюли у скруглённого конца. Теперь:
· колпачок живёт ВНЕ клипа (это форма, а не свечение);
· его носитель инсетнут на радиус с обеих сторон
  (left/right = --tip-h/2), поэтому центр едет r → W−r и круг
  всегда целиком внутри пилюли, касаясь скруглённого конца.
Свечение по-прежнему клипуется краями дорожки — наружу не выходит.

ГЕЙТ И ЖАР РАЗДЕЛЕНЫ ПО СЛОЯМ (важно для отзывчивости):
· --tip-in (наличие свечения у краёв) пишется на слои и НЕ
  анимируется — свет обязан идти за пальцем без задержки;
· --tip-heat (энергия: играет/пауза, звучит/mute) стоит на
  обёртке .onyx-tip-glow и анимируется opacity — пауза остывает
  плавно, а не выключается за кадр. Вложенные opacity
  перемножаются, поэтому оба канала независимы по времени.
Правило гейта ОДНО на все ползунки: tipGate(f).

Два режима драйвера:
· frame:true  — хотбар: transform носителей пишется напрямую с
  !important (перебивает легаси-записи оболочки в любом порядке
  кадров), позиция приходит из PlaybackClock;
· frame:false — перемотка/громкость: позиция уже течёт из
  --pv-p/--pv-v через CSS-карту (тот же вар, что красит fill),
  драйвер пишет ТОЛЬКО гейт — рассинхрон полосы и кончика
  невозможен by design.
============================================================ */

/** Квантование гейта: 50 шагов — без записи на каждый кадр. */
export const TIP_GATE_STEP = 50;

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Единое правило наличия свечения: нет позиции / финиш — света нет.
 * @param {number} f доля заполнения 0…1
 * @returns {number} квантованный гейт 0…1
 */
export function tipGate(f) {
  const p = clamp01(Number(f) || 0);
  const raw = clamp01(Math.min(p * 90, (1 - p) * 45));
  return Math.round(raw * TIP_GATE_STEP) / TIP_GATE_STEP;
}

/**
 * Каноническая разметка кончика. Единственный источник структуры —
 * её же берёт screenTemplate.js для перемотки и громкости.
 * @param {{mode?:string}} [o] mode попадает в data-mode (adopt/own у хотбара)
 */
export function tipMarkup({ mode = '' } = {}) {
  const attr = mode ? ` data-mode="${mode}"` : '';
  return `<i class="onyx-tip"${attr} aria-hidden="true">`
    + '<i class="onyx-tip-clip"><i class="onyx-tip-glow"><i class="onyx-tip-carrier">'
    + '<i class="onyx-tip-trail"></i><i class="onyx-tip-spill"></i><i class="onyx-tip-halo"></i>'
    + '</i></i></i>'
    + '<i class="onyx-tip-cap-carrier"><i class="onyx-tip-cap"></i></i>'
    + '</i>';
}

const NOOP = { el: null, update() {}, setCool() {}, destroy() {} };

/**
 * Драйвер кончика. Мемоизация: DOM пишется только при реальном
 * изменении значения (сталл/пауза не пишут ничего).
 * @param {HTMLElement} el элемент .onyx-tip
 * @param {{frame?:boolean}} [o]
 */
export function createTipDriver(el, { frame = false } = {}) {
  if (!el) {
    console.warn('[SliderTip] элемент не передан — кончик не смонтирован');
    return NOOP;
  }
  const carrier = el.querySelector('.onyx-tip-carrier');
  const capCarrier = el.querySelector('.onyx-tip-cap-carrier');
  let lastP = -1, lastIn = -1, lastCool = null;

  return {
    el,
    /** Единый вход: доля заполнения. Пишет гейт (+transform в frame-режиме). */
    update(f) {
      const p = clamp01(Number(f) || 0);
      if (p !== lastP) {
        lastP = p;
        if (frame) {
          const t = 'translateX(' + (p * 100) + '%)';
          if (carrier) carrier.style.setProperty('transform', t, 'important');
          if (capCarrier) capCarrier.style.setProperty('transform', t, 'important');
        }
      }
      const gate = tipGate(p);
      if (gate !== lastIn) {
        lastIn = gate;
        el.style.setProperty('--tip-in', String(gate));
      }
    },
    /** Пауза / mute: жар остывает плавно (opacity обёртки glow). */
    setCool(on) {
      const v = !!on;
      if (v === lastCool) return;
      lastCool = v;
      el.classList.toggle('is-cool', v);
    },
    destroy() {
      lastP = -1; lastIn = -1; lastCool = null;
      el.style.removeProperty('--tip-in');
      el.classList.remove('is-cool');
      if (carrier) carrier.style.removeProperty('transform');
      if (capCarrier) capCarrier.style.removeProperty('transform');
    },
  };
}

/**
 * Смонтировать кончик внутрь узла (хотбар). Возвращает драйвер,
 * дополненный el; destroy() снимает и узел.
 * @param {HTMLElement} host
 * @param {{frame?:boolean, mode?:string}} [o]
 */
export function mountTip(host, { frame = false, mode = '' } = {}) {
  if (!host) {
    console.warn('[SliderTip] host не передан — кончик не создан');
    return NOOP;
  }
  const wrap = document.createElement('template');
  wrap.innerHTML = tipMarkup({ mode });
  const el = wrap.content.firstElementChild;
  host.appendChild(el);
  const driver = createTipDriver(el, { frame });
  return {
    el,
    update: driver.update,
    setCool: driver.setCool,
    destroy() {
      driver.destroy();
      try { el.remove(); } catch (_) { /* noop */ }
    },
  };
}

// TODO: Future Enhancement — кончик для ползунков триммера
// (там сейчас нативный .range с gradient-fill поверх --p).
export default { tipGate, tipMarkup, createTipDriver, mountTip, TIP_GATE_STEP };