// js/components/coverPulse/painter.js
/* ============================================================
ONYX · Отрисовка контурного пульса (canvas).
Настоящее свечение, а не толстая полупрозрачная линия:
аддитивные проходы (globalCompositeOperation='lighter') —
широкий блум → тело → ядро → кометный хвост, плюс голова на
радиальном градиенте. Слои СУММИРУЮТСЯ в перегрев.

ЧТО ИЗМЕНЕНО: «СГУСТОК ЭНЕРГИИ» НА КОНЧИКАХ.
Раньше голова была одной статичной по форме градиентной точкой,
а всплеск зависел только от медленной пружины — редкий и вялый.
Теперь на кончике три слоя:
· ВСПЫШКА (flare) — отдельный горячий радиальный залп с почти
  белым центром, мгновенная атака и спад ~130 мс;
· ИСКРОВЫЕ ШТРИХИ — два коротких ярких окна дэша сразу ЗА
  кончиком по контуру: читаются как выброс энергии назад;
· ГОРЯЧАЯ ТОЧКА — плотное ядро, радиус растёт от flare.
Всё вписано в существующий --pv-pulse-outset: вспышка стала
ЧАЩЕ и ЯРЧЕ, а не геометрически больше — safe-зона не меняется.
Кометный хвост удлинён и подсвечен вспышкой.
Пути статические (geometry.js), дэш-массивы переиспользуются.
На светлой теме аддитив уходит в пересвет: тёмный акцент,
обычное наложение и повышенные альфы.
============================================================ */

import { rgb, rgba } from '../../utils/color.js';
import { tipAt, mirrorTip } from './geometry.js';

const TAU = Math.PI * 2;
const EMPTY = [];
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);

export function createPainter(ctx) {
  let W = 0, H = 0;
  let contour = null;
  let coreW = 2.5;
  let pal = {
    bloom: { r: 57, g: 255, b: 20 },
    core: { r: 57, g: 255, b: 20 },
    hot: { r: 200, g: 255, b: 190 },
    additive: true,
    boost: 1,
  };
  let quality = { bloom: true, waves: true };

  /* Переиспользуемые дэш-массивы: setLineDash копирует значения. */
  const dashArc = [0, 0];
  const dashWin = [0, 0, 0, 0];

  function resize(canvas, w, h, dpr) {
    W = w; H = h;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function stroke(path, dash, width, alpha, color) {
    const a = clamp01(alpha);
    if (a <= 0.002 || width <= 0) return;
    ctx.setLineDash(dash);
    ctx.lineWidth = width;
    ctx.globalAlpha = a;
    ctx.strokeStyle = color;
    ctx.stroke(path);
  }

  function side(path, len, s, big, bloomC, coreC, hotC) {
    if (len < 1) return;
    const k = pal.boost;
    dashArc[0] = len; dashArc[1] = big;
    if (quality.bloom) {
      stroke(path, dashArc, coreW * (4.2 + s.beat * 3.0),
        (0.030 + s.glow * 0.055 + s.beat * 0.07) * k, bloomC);
    }
    stroke(path, dashArc, coreW * (2.3 + s.beat * 1.5),
      (0.085 + s.glow * 0.13 + s.beat * 0.14) * k, bloomC);
    stroke(path, dashArc, coreW * (1 + s.beat * 0.35),
      (0.40 + s.glow * 0.30 + s.beat * 0.28) * k, coreC);

    if (quality.waves) {
      /* кометный хвост — длиннее и ярче на вспышке */
      const tail = Math.min(len, s.tail * contour.halfLen);
      dashWin[0] = 0;
      dashWin[1] = Math.max(0, len - tail);
      dashWin[2] = tail;
      dashWin[3] = big;
      stroke(path, dashWin, coreW * (1.1 + s.beat * 0.5),
        (0.40 + s.beat * 0.45 + s.flare * 0.35) * k, hotC);

      /* искровые штрихи сразу за кончиком — «выброс энергии» */
      if (s.flare > 0.05) {
        const sp = Math.min(len, contour.halfLen * (0.028 + 0.05 * s.flare));
        const gap = contour.halfLen * 0.018;
        for (let i = 0; i < 2; i++) {
          const end = len - i * (sp + gap);
          const start = Math.max(0, end - sp);
          if (end <= 1 || end - start <= 0.5) break;
          dashWin[0] = 0; dashWin[1] = start; dashWin[2] = end - start; dashWin[3] = big;
          stroke(path, dashWin, coreW * (1.35 - i * 0.4),
            (0.60 - i * 0.24) * s.flare * k, hotC);
        }
      }
    }
  }

  function head(x, y, s, hotC) {
    const k = pal.boost;
    const f = s.flare;
    ctx.setLineDash(EMPTY);

    /* 1. Горячий залп вспышки (быстрый канал, не пружина). */
    if (f > 0.02) {
      const Rf = coreW * (2.2 + f * 2.6);
      const gf = ctx.createRadialGradient(x, y, 0, x, y, Rf);
      gf.addColorStop(0, rgba(pal.hot, clamp01((0.30 + 0.70 * f) * k)));
      gf.addColorStop(0.16, rgba(pal.hot, clamp01(0.62 * f * k)));
      gf.addColorStop(0.40, rgba(pal.core, clamp01(0.34 * f * k)));
      gf.addColorStop(0.70, rgba(pal.bloom, clamp01(0.14 * f * k)));
      gf.addColorStop(1, rgba(pal.bloom, 0));
      ctx.globalAlpha = 1;
      ctx.fillStyle = gf;
      ctx.beginPath(); ctx.arc(x, y, Rf, 0, TAU); ctx.fill();
    }

    /* 2. Основное тело головы (пружина head — плавное раздувание). */
    const R = coreW * 1.6 * s.headFactor;
    if (R > 0) {
      const a = clamp01((0.70 + s.beat * 0.30) * k);
      const grd = ctx.createRadialGradient(x, y, 0, x, y, R);
      grd.addColorStop(0, rgba(pal.hot, a));
      grd.addColorStop(0.22, rgba(pal.core, a * 0.66));
      grd.addColorStop(0.58, rgba(pal.bloom, a * 0.22));
      grd.addColorStop(1, rgba(pal.bloom, 0));
      ctx.globalAlpha = 1;
      ctx.fillStyle = grd;
      ctx.beginPath(); ctx.arc(x, y, R, 0, TAU); ctx.fill();
    }

    /* 3. Плотная горячая точка — «сгусток». */
    const dotR = coreW * (0.45 + s.beat * 0.40 + f * 0.55);
    ctx.globalAlpha = clamp01(0.72 + s.beat * 0.20 + f * 0.28);
    ctx.fillStyle = hotC;
    ctx.beginPath(); ctx.arc(x, y, dotR, 0, TAU); ctx.fill();
  }

  function draw(s) {
    if (!contour || !W || !H) return;
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = pal.additive ? 'lighter' : 'source-over';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const big = contour.halfLen * 2 + 100;
    const bloomC = rgb(pal.bloom), coreC = rgb(pal.core), hotC = rgb(pal.hot);
    const k = pal.boost;

    /* базовая дорожка — путь, по которому читаются дуги */
    ctx.setLineDash(EMPTY);
    ctx.lineWidth = Math.max(1, coreW * 0.5);
    ctx.globalAlpha = clamp01((0.05 + s.level * 0.06) * k);
    ctx.strokeStyle = bloomC;
    ctx.stroke(contour.full);

    const lenR = s.lenRight * contour.halfLen;
    const lenL = s.lenLeft * contour.halfLen;
    side(contour.right, lenR, s, big, bloomC, coreC, hotC);
    side(contour.left, lenL, s, big, bloomC, coreC, hotC);

    /* бегущие волны от бита: окно ползёт по контуру и гаснет у конца */
    if (quality.waves && s.waves && s.waves.length) {
      const wLen = contour.halfLen * 0.11;
      for (const w of s.waves) {
        const pos = w.p * contour.halfLen;
        const room = Math.max(0, Math.min(lenR, lenL) - pos);
        const seg = Math.min(wLen, room);
        if (seg <= 1) continue;
        const fade = Math.sin(Math.PI * clamp01(w.p));
        dashWin[0] = 0; dashWin[1] = pos; dashWin[2] = seg; dashWin[3] = big;
        const a = (0.34 + 0.60 * w.a) * fade * k;
        stroke(contour.right, dashWin, coreW * 1.35, a, hotC);
        stroke(contour.left, dashWin, coreW * 1.35, a, hotC);
      }
    }

    if (lenR > 1) head(...tipAt(contour, lenR), s, hotC);
    if (lenL > 1) head(...mirrorTip(contour, tipAt(contour, lenL)), s, hotC);

    ctx.globalAlpha = 1;
    ctx.setLineDash(EMPTY);
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Статичный контур: eco-тир / reduced-motion / спектр выключен. */
  function drawStatic() {
    if (!contour || !W || !H) return;
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash(EMPTY);
    ctx.lineWidth = coreW;
    ctx.globalAlpha = pal.additive ? 0.28 : 0.34;
    ctx.strokeStyle = rgb(pal.core);
    ctx.stroke(contour.full);
    ctx.globalAlpha = 1;
  }

  function clear() {
    if (W && H) ctx.clearRect(0, 0, W, H);
  }

  return {
    resize,
    draw,
    drawStatic,
    clear,
    setContour(c, w) { contour = c; coreW = w || 2.5; },
    setPalette(p) { pal = p; },
    setQuality(q) { quality = q; },
    get ready() { return !!contour && W > 0 && H > 0; },
  };
}

export default { createPainter };