// js/utils/demoCover.js
/* ============================================================
ONYX · Демонстрационные обложки для превью переходов.
Превью в настройках обязано работать ОФЛАЙН в APK: никаких внешних
картинок, никаких ассетов в репозитории — два альбома рисуются
canvas'ом на месте (512×512 JPEG, ~30–60 КБ каждый).

Цвета здесь — ПИКСЕЛИ ИЗОБРАЖЕНИЯ (как белая подложка coverJpeg и
coverBackdrop в utils/image.js), а не палитра интерфейса: обложка
по определению не зависит от темы, наоборот — адаптивная тема
берёт акцент ИЗ неё. Поэтому литералы тут осознанны и не нарушают
инвариант «цвета только из токенов».

Два намеренно разных мира, чтобы любой шейдер читался сразу:
· night  — холодная ночная сцена: индиго/фиолет, луна, кольца, звёзды;
· sunset — тёплый ретро-закат: янтарь/малина, солнце с полосами,
           горы и перспективная сетка.
Разные цветовые семьи + разная геометрия = волна, шторка, мозаика
и помехи видны отчётливо, а не «серое по серому».

Шум детерминированный (utils/random.mulberry32): превью выглядит
одинаково на каждом заходе, случайных «мерцаний» при пересборке нет.
Модуль чистый: DOM-экранов и Store не знает, возвращает Blob.
============================================================ */
import { makeCanvas, canvasToBlob } from './image.js';
import { mulberry32 } from './random.js';

const SIZE = 512;
const TAU = Math.PI * 2;

/** Скруглённый прямоугольник без roundRect (старые WebView). */
function roundRectPath(ctx, x, y, w, h, r) {
  const k = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.lineTo(x + w - k, y);
  ctx.arcTo(x + w, y, x + w, y + k, k);
  ctx.lineTo(x + w, y + h - k);
  ctx.arcTo(x + w, y + h, x + w - k, y + h, k);
  ctx.lineTo(x + k, y + h);
  ctx.arcTo(x, y + h, x, y + h - k, k);
  ctx.lineTo(x, y + k);
  ctx.arcTo(x, y, x + k, y, k);
  ctx.closePath();
}

/** Плёночное зерно: короткие полупрозрачные точки, без ctx.filter. */
function grain(ctx, rnd, n) {
  for (let i = 0; i < n; i++) {
    const x = rnd() * SIZE;
    const y = rnd() * SIZE;
    const a = (rnd() * 0.05).toFixed(3);
    ctx.fillStyle = rnd() > 0.5
      ? 'rgba(255,255,255,' + a + ')'
      : 'rgba(0,0,0,' + a + ')';
    ctx.fillRect(x, y, 1.6, 1.6);
  }
}

function vignette(ctx) {
  const g = ctx.createRadialGradient(SIZE / 2, SIZE / 2, SIZE * 0.28, SIZE / 2, SIZE / 2, SIZE * 0.78);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.42)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, SIZE, SIZE);
}

/* ---------- Ночь: индиго, луна, кольца, звёзды ---------- */
function paintNight(ctx) {
  const rnd = mulberry32(20270102);

  const bg = ctx.createLinearGradient(0, 0, SIZE, SIZE);
  bg.addColorStop(0, '#131A3A');
  bg.addColorStop(0.46, '#2B1B54');
  bg.addColorStop(1, '#080A16');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, SIZE, SIZE);

  const auroraA = ctx.createRadialGradient(SIZE * 0.22, SIZE * 0.18, 0, SIZE * 0.22, SIZE * 0.18, SIZE * 0.66);
  auroraA.addColorStop(0, 'rgba(86,140,255,0.42)');
  auroraA.addColorStop(1, 'rgba(86,140,255,0)');
  ctx.fillStyle = auroraA;
  ctx.fillRect(0, 0, SIZE, SIZE);

  const auroraB = ctx.createRadialGradient(SIZE * 0.86, SIZE * 0.9, 0, SIZE * 0.86, SIZE * 0.9, SIZE * 0.6);
  auroraB.addColorStop(0, 'rgba(206,86,255,0.32)');
  auroraB.addColorStop(1, 'rgba(206,86,255,0)');
  ctx.fillStyle = auroraB;
  ctx.fillRect(0, 0, SIZE, SIZE);

  /* Звёзды */
  for (let i = 0; i < 170; i++) {
    const x = rnd() * SIZE;
    const y = rnd() * SIZE * 0.86;
    const a = (0.14 + rnd() * 0.6).toFixed(2);
    const r = 0.4 + rnd() * 1.5;
    ctx.fillStyle = 'rgba(255,255,255,' + a + ')';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }

  const cx = SIZE * 0.63, cy = SIZE * 0.40, r = SIZE * 0.235;

  /* Ореол луны */
  const halo = ctx.createRadialGradient(cx, cy, r * 0.7, cx, cy, r * 2.15);
  halo.addColorStop(0, 'rgba(150,220,255,0.34)');
  halo.addColorStop(1, 'rgba(150,220,255,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, SIZE, SIZE);

  /* Диск */
  const disc = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  disc.addColorStop(0, '#EAF6FF');
  disc.addColorStop(0.5, '#7FB6FF');
  disc.addColorStop(1, '#3E5BD6');
  ctx.fillStyle = disc;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fill();

  /* Кратеры — лёгкие пятна, чтобы диск не был плоским */
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.clip();
  for (let i = 0; i < 9; i++) {
    const a = rnd() * TAU;
    const d = rnd() * r * 0.78;
    const rr = r * (0.06 + rnd() * 0.15);
    ctx.fillStyle = 'rgba(30,48,120,' + (0.10 + rnd() * 0.14).toFixed(2) + ')';
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, rr, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  /* Орбитальные кольца */
  ctx.lineWidth = 1.4;
  for (let k = 0; k < 4; k++) {
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.09 - k * 0.016).toFixed(3) + ')';
    ctx.beginPath();
    ctx.arc(cx, cy, r * (1.22 + k * 0.17), 0, TAU);
    ctx.stroke();
  }

  /* Горизонтальные линии нижней трети */
  for (let y = SIZE * 0.70; y < SIZE; y += 7) {
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    ctx.fillRect(0, y, SIZE, 1);
  }

  /* Знак бренда в углу — перекликается с иконкой приложения */
  const s = SIZE * 0.145, x = SIZE * 0.085, y = SIZE * 0.775;
  ctx.fillStyle = 'rgba(244,244,245,0.92)';
  roundRectPath(ctx, x, y, s, s, s * 0.28);
  ctx.fill();
  ctx.fillStyle = '#12142A';
  roundRectPath(ctx, x + s * 0.34, y + s * 0.34, s * 0.32, s * 0.32, s * 0.11);
  ctx.fill();

  grain(ctx, rnd, 1300);
  vignette(ctx);
}

/* ---------- Закат: янтарь, солнце полосами, горы, сетка ---------- */
function paintSunset(ctx) {
  const rnd = mulberry32(19750814);

  const bg = ctx.createLinearGradient(0, 0, 0, SIZE);
  bg.addColorStop(0, '#FFC24D');
  bg.addColorStop(0.34, '#FF6A3D');
  bg.addColorStop(0.68, '#B02A6A');
  bg.addColorStop(1, '#2B1030');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, SIZE, SIZE);

  const cx = SIZE * 0.5, cy = SIZE * 0.455, r = SIZE * 0.235;

  const halo = ctx.createRadialGradient(cx, cy, r * 0.6, cx, cy, r * 2.3);
  halo.addColorStop(0, 'rgba(255,196,90,0.45)');
  halo.addColorStop(1, 'rgba(255,120,60,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, SIZE, SIZE);

  /* Солнце с ретро-полосами: полосы красятся ТЕМ ЖЕ фоновым
     градиентом, поэтому вырезы совпадают с небом пиксель в пиксель. */
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.clip();
  const sun = ctx.createLinearGradient(0, cy - r, 0, cy + r);
  sun.addColorStop(0, '#FFF3C4');
  sun.addColorStop(0.55, '#FFC24D');
  sun.addColorStop(1, '#FF5A2E');
  ctx.fillStyle = sun;
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  ctx.fillStyle = bg;
  for (let i = 0; i < 7; i++) {
    const y = cy + r * 0.10 + i * (r * 0.20);
    const h = r * 0.045 + i * (r * 0.022);
    ctx.fillRect(0, y, SIZE, h);
  }
  ctx.restore();

  /* Горы */
  ctx.fillStyle = '#20102E';
  ctx.beginPath();
  ctx.moveTo(-10, SIZE * 0.80);
  ctx.lineTo(SIZE * 0.24, SIZE * 0.565);
  ctx.lineTo(SIZE * 0.52, SIZE * 0.80);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#170B24';
  ctx.beginPath();
  ctx.moveTo(SIZE * 0.36, SIZE * 0.82);
  ctx.lineTo(SIZE * 0.72, SIZE * 0.545);
  ctx.lineTo(SIZE * 1.05, SIZE * 0.82);
  ctx.closePath();
  ctx.fill();

  /* Земля + перспективная сетка */
  ctx.fillStyle = '#150A20';
  ctx.fillRect(0, SIZE * 0.795, SIZE, SIZE * 0.205);
  ctx.strokeStyle = 'rgba(255,120,200,0.34)';
  ctx.lineWidth = 1.2;
  const vy = SIZE * 0.795;
  for (let i = -7; i <= 7; i++) {
    ctx.beginPath();
    ctx.moveTo(SIZE * 0.5, vy);
    ctx.lineTo(SIZE * 0.5 + i * SIZE * 0.22, SIZE);
    ctx.stroke();
  }
  let y = vy + 4;
  let stepY = 4;
  while (y < SIZE) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(SIZE, y);
    ctx.stroke();
    stepY *= 1.42;
    y += stepY;
  }

  /* Тёплая дымка над горизонтом */
  const haze = ctx.createLinearGradient(0, vy - SIZE * 0.10, 0, vy + SIZE * 0.02);
  haze.addColorStop(0, 'rgba(255,150,90,0)');
  haze.addColorStop(1, 'rgba(255,150,90,0.28)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, vy - SIZE * 0.10, SIZE, SIZE * 0.12);

  grain(ctx, rnd, 1300);
  vignette(ctx);
}

/**
 * Обложка-заглушка для превью. Никогда не бросает наружу без причины:
 * при недоступности canvas вызывающий получает исключение и показывает
 * честное сообщение (карточка настроек это обрабатывает).
 * @param {'night'|'sunset'} kind
 * @returns {Promise<Blob>} JPEG 512×512
 */
export async function demoCoverBlob(kind = 'night') {
  const canvas = makeCanvas(SIZE, SIZE);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas2dUnavailable');
  ctx.imageSmoothingEnabled = true;
  if (kind === 'sunset') paintSunset(ctx);
  else paintNight(ctx);
  const blob = await canvasToBlob(canvas, 'image/jpeg', 0.9);
  if (!blob || !blob.size) throw new Error('demoCoverEncodeFailed');
  return blob;
}

export default { demoCoverBlob };