/* ============================================================
ONYX · Генератор иконок приложения без зависимостей.
Чистый PNG-энкодер (zlib + CRC32) рисует фирменный знак.

НЕЙТРАЛЬНЫЙ ЗНАК ВМЕСТО НЕОНА.
Растровые launcher-иконки (legacy API 23–25 и маски лаунчеров)
больше не зашивают цвет конкретной темы: знак рисуется светлым
графитом (токен text-1 тёмной палитры) на тёмном поле. Так иконка
не спорит ни с графитовым Onyx Adaptive, ни с неоновым Onyx Green.
На Android 13+ цвет приходит от системы: adaptive-иконка несёт
monochrome-слой (native-res/mipmap-anydpi-v26), который лаунчер
тонирует палитрой обоев вместе со всеми остальными иконками.
Внутри приложения знак красится темой (сплэш, лоадер, «О приложении»,
favicon — utils/brandIcon.js).

Сгенерированные PNG в .gitignore: CI собирает их через npm run native
(make-icon → native-assets), workflow менять не нужно.
Запуск: npm run icon (или npm run native — включает этот шаг).
============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const MARK = [244, 244, 245];   // нейтральный знак (text-1 тёмной палитры)
const DARK = [10, 10, 11];      // поле (bg)

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c; }
  return t;
})();

function crc32(buf) { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ -1) >>> 0; }

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

/* Знаковая дистанция до скруглённого квадрата */
function sdRound(px, py, c, half, r) {
  const dx = Math.abs(px - c) - (half - r), dy = Math.abs(py - c) - (half - r);
  const ax = Math.max(dx, 0), ay = Math.max(dy, 0);
  return Math.min(Math.max(dx, dy), 0) + Math.hypot(ax, ay) - r;
}

/**
 * Растровый рендер знака поверх фона none|square|circle.
 * Пропорции знака — из 24-вьюпорта бренда: квадрат 18 (rx 5),
 * дырка 6 (rx 2). markFraction — доля холста под внешний квадрат
 * (0.75 = исходный logo.png; 0.62 = launcher с запасом под маски).
 * Суперсэмплинг samples×samples — ровные края без «лесенки».
 */
function renderIcon(size, { background = 'none', markFraction = 0.75, samples = 2 } = {}) {
  const c = size / 2;
  const k = markFraction / 0.75;
  const outerHalf = size * 0.375 * k;
  const outerR = size * (5 / 24) * k;
  const innerHalf = size * 0.125 * k;
  const innerR = size * (2 / 24) * k;
  const offs = Array.from({ length: samples }, (_, i) => (i + 0.5) / samples);
  const n = samples * samples;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  let o = 0;
  for (let y = 0; y < size; y++) {
    raw[o++] = 0; // фильтр строки: none
    for (let x = 0; x < size; x++) {
      let aOut = 0, aIn = 0, aBg = 0;
      for (const oy of offs) for (const ox of offs) {
        const px = x + ox, py = y + oy;
        if (sdRound(px, py, c, outerHalf, outerR) <= 0) aOut++;
        if (sdRound(px, py, c, innerHalf, innerR) <= 0) aIn++;
        if (background === 'circle' && Math.hypot(px - c, py - c) <= c) aBg++;
      }
      const covOut = aOut / n, covIn = aIn / n;
      const covBg = background === 'square' ? 1 : (background === 'circle' ? aBg / n : 0);
      /* Слой фона (тёмный), затем знак поверх — альфа-композитинг. */
      let r = DARK[0], g = DARK[1], b = DARK[2], a = covBg;
      if (covOut > 0) {
        const kk = covIn / covOut;
        const mr = MARK[0] * (1 - kk) + DARK[0] * kk;
        const mg = MARK[1] * (1 - kk) + DARK[1] * kk;
        const mb = MARK[2] * (1 - kk) + DARK[2] * kk;
        const outA = covOut + a * (1 - covOut);
        r = (mr * covOut + r * a * (1 - covOut)) / outA;
        g = (mg * covOut + g * a * (1 - covOut)) / outA;
        b = (mb * covOut + b * a * (1 - covOut)) / outA;
        a = outA;
      }
      raw[o++] = Math.round(r);
      raw[o++] = Math.round(g);
      raw[o++] = Math.round(b);
      raw[o++] = Math.round(a * 255);
    }
  }
  return raw;
}

function encodePng(size, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

const root = process.cwd();

function write(rel, buf) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, buf);
  console.log(`[icon] ✓ ${rel} (${(buf.length / 1024).toFixed(1)} КБ)`);
}

try {
  /* 1. Исходник 1024 — прозрачные углы, для брендинга/assets. */
  write(path.join('assets', 'logo.png'), encodePng(1024, renderIcon(1024, { background: 'none', markFraction: 0.75, samples: 2 })));

  /* 2. Legacy launcher-иконки всех плотностей (API 23–25 и маски лаунчеров). */
  const DENSITIES = [['mdpi', 48], ['hdpi', 72], ['xhdpi', 96], ['xxhdpi', 144], ['xxxhdpi', 192]];
  for (const [dpi, size] of DENSITIES) {
    write(`native-res/mipmap-${dpi}/ic_launcher.png`,
      encodePng(size, renderIcon(size, { background: 'square', markFraction: 0.62, samples: 4 })));
    write(`native-res/mipmap-${dpi}/ic_launcher_round.png`,
      encodePng(size, renderIcon(size, { background: 'circle', markFraction: 0.62, samples: 4 })));
  }
  console.log('[icon] adaptive (API 26+): статические XML native-res/mipmap-anydpi-v26 + drawable/ic_onyx_launcher_*');
  console.log('[icon] знак нейтральный; цвет на Android 13+ даёт monochrome-слой (тематические иконки)');
  console.log('[icon] дальше: npm run native → копирование native-res в android/app/src/main/res');
} catch (e) {
  console.error('[icon] генерация не удалась:', e);
  process.exit(1);
}