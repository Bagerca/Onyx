/* ============================================================
ONYX · Генератор исходника иконки приложения без зависимостей.
Чистый PNG-энкодер (zlib + CRC32) рисует фирменный знак 1024×1024
с суперсэмплингом 2×2 — ровные скругления без «лесенки».
Результат: assets/logo.png — единый источник для @capacitor/assets.
Запуск: npm run icon
============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
const SIZE = 1024;
const GREEN = [57, 255, 20];   // --accent-neon
const DARK = [10, 10, 11];     // --bg
const OUT = path.join(process.cwd(), 'assets', 'logo.png');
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
const C = SIZE / 2;
const OUTER_HALF = SIZE * 0.375, OUTER_R = SIZE * (5 / 24);
const INNER_HALF = SIZE * 0.125, INNER_R = SIZE * (2 / 24);
const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
let o = 0;
for (let y = 0; y < SIZE; y++) {
raw[o++] = 0; // фильтр строки: none
for (let x = 0; x < SIZE; x++) {
let aOut = 0, aIn = 0;
for (const oy of [0.25, 0.75]) for (const ox of [0.25, 0.75]) {
const px = x + ox, py = y + oy;
if (sdRound(px, py, C, OUTER_HALF, OUTER_R) <= 0) aOut++;
if (sdRound(px, py, C, INNER_HALF, INNER_R) <= 0) aIn++;
}
const covOut = aOut / 4, covIn = aIn / 4;
const k = covOut > 0 ? covIn / covOut : 0;
raw[o++] = Math.round(GREEN[0] * (1 - k) + DARK[0] * k);
raw[o++] = Math.round(GREEN[1] * (1 - k) + DARK[1] * k);
raw[o++] = Math.round(GREEN[2] * (1 - k) + DARK[2] * k);
raw[o++] = Math.round(covOut * 255);
}
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0); ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
const png = Buffer.concat([
Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
chunk('IHDR', ihdr),
chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
chunk('IEND', Buffer.alloc(0))
]);
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, png);
console.log(`[icon] ✓ assets/logo.png (${SIZE}×${SIZE}, ${(png.length / 1024).toFixed(1)} КБ)`);
console.log('[icon] дальше: npx --yes @capacitor/assets generate --android');