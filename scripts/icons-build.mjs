// scripts/icons-build.mjs
/* ============================================================
ONYX · Сборка js/utils/icons.js из отдельных icons/*.svg.
Запуск: npm run icons:build   ·   проверка: npm run icons:check
Входит в npm run sync, поэтому правка SVG доезжает до APK сама.
ИСТОЧНИК ПРАВДЫ — icons/. Реестр — артефакт: ручная правка
icons.js будет перезаписана следующей сборкой (это и есть
защита «случайно не сломать иконку»).
Форма записи:
· канонический корень (24-грид, stroke-2 либо filled) → S('…')
  / S('…', true) — компактно, как в исходном реестре;
· ЛЮБОЙ другой корень (свой viewBox, stroke-width, доп. атрибуты)
  → полная строка SVG. Сложные иконки сохраняются байт-в-байт.
Чистка: XML-пролог, DOCTYPE, комментарии, width/height у корня
(размеры задают CSS-токены). Порядок — icons/manifest.json,
новые файлы дописываются по алфавиту.
Валидация: единственный корень <svg> с обязательным viewBox
(без атрибутов icon(name, cls) потеряет class), непустая
начинка, camelCase-имя файла, отказ на <script>, предупреждение
на хардкод-цвет вместо currentColor.
БЕЗОПАСНОСТЬ SYNC: нет папки icons/ или в ней нет SVG → скрипт
ничего не пишет и выходит с кодом 0, чтобы sync не ломался до
одноразового npm run icons:split.
============================================================ */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const DIR = path.join(root, 'icons');
const MANIFEST = path.join(DIR, 'manifest.json');
const OUT = path.join(root, 'js', 'utils', 'icons.js');
const CHECK = process.argv.includes('--check');

const CANON_OUTLINE = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const CANON_FILLED = 'viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"';

const HEADER = [
'// js/utils/icons.js',
'/* ============================================================',
'ONYX · Единый источник SVG. currentColor → наследуют тему.',
'СГЕНЕРИРОВАНО scripts/icons-build.mjs — ВРУЧНУЮ НЕ РЕДАКТИРОВАТЬ.',
'Источник правды: icons/<имя>.svg + icons/manifest.json (порядок).',
'Правка иконки: открыть icons/<имя>.svg → npm run icons:build.',
'Разбор реестра на исходники (один раз): npm run icons:split.',
'Проверка синхронности: npm run icons:check.',
'Язык форм: скругленные квадраты, без кругов.',
'Каноническая обёртка (24-грид, stroke-2 / filled) собирается',
'хелпером S(); иконка с любыми другими атрибутами корня хранится',
'полной строкой SVG — сложные иконки не теряют ничего.',
'============================================================ */',
].join('\n');

const S_LINE = 'const S = (inner, filled = false) =>\n'
+ '`<svg viewBox="0 0 24 24" ${filled ? \'fill="currentColor" stroke="none"\' : \'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"\'} aria-hidden="true">${inner}</svg>`;';

const ICON_FN = 'export function icon(name, cls = \'\') {\n'
+ 'const svg = icons[name] || icons.info;\n'
+ 'return cls ? svg.replace(\'<svg \', `<svg class="${cls}" `) : svg;\n'
+ '}';

/** Одиночный корень <svg …>…</svg>, кавычки в атрибутах учтены. */
function rootOf(text) {
const s = String(text || '');
if (!/^<svg\b/i.test(s)) return null;
let i = 4, q = null;
for (; i < s.length; i++) {
const c = s[i];
if (q) { if (c === q) q = null; continue; }
if (c === '"' || c === "'") { q = c; continue; }
if (c === '>') break;
}
if (i >= s.length) return null;
const rest = s.slice(i + 1);
const close = rest.lastIndexOf('</svg');
if (close < 0) return null;
if (rest.slice(close).replace(/^<\/svg\s*>/i, '').trim()) return null;
return { attrs: s.slice(4, i), inner: rest.slice(0, close) };
}

/** Пролог/DOCTYPE/комментарии долой, пробелы нормализованы. */
function clean(text) {
return String(text)
.replace(/^\uFEFF/, '')
.replace(/<\?xml[\s\S]*?\?>/gi, '')
.replace(/<!DOCTYPE[\s\S]*?>/gi, '')
.replace(/<!--[\s\S]*?-->/g, '')
.trim();
}

const normAttrs = a => String(a).replace(/\s+/g, ' ').trim();
const dropSize = a => a
.replace(/\s*\b(?:width|height)\s*=\s*"[^"]*"/gi, '')
.replace(/\s*\b(?:width|height)\s*=\s*'[^']*'/gi, '');

/** Строковый литерал JS в одинарных кавычках (стиль реестра). */
function jsStr(s) {
return "'" + String(s)
.replace(/\\/g, '\\\\')
.replace(/'/g, "\\'")
.replace(/\r/g, '')
.replace(/\n/g, '\\n') + "'";
}

function readOrder() {
try {
const m = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
if (m && Array.isArray(m.order)) return m.order.filter(n => typeof n === 'string');
} catch (_) { /* манифеста нет — соберём по алфавиту */ }
return [];
}

function main() {
if (!fs.existsSync(DIR)) {
console.warn('[icons-build] папки icons/ нет — icons.js оставлен как есть. Выполните: npm run icons:split');
return;
}
const files = fs.readdirSync(DIR).filter(f => f.toLowerCase().endsWith('.svg'));
if (!files.length) {
console.warn('[icons-build] в icons/ нет .svg — icons.js оставлен как есть. Выполните: npm run icons:split');
return;
}
const byName = new Map();
for (const f of files) {
const name = f.slice(0, -4);
if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) {
console.error('[icons-build] имя файла не годится для ключа реестра (нужен camelCase):', f);
process.exit(1);
}
if (byName.has(name)) {
console.error('[icons-build] дубль имени иконки (регистр расширения?):', f);
process.exit(1);
}
byName.set(name, f);
}
const order = readOrder();
const names = [
...order.filter(n => byName.has(n)),
...[...byName.keys()].filter(n => !order.includes(n)).sort((a, b) => a.localeCompare(b)),
];
const missing = order.filter(n => !byName.has(n));
if (missing.length) console.warn('[icons-build] в манифесте есть имена без файла (пропущены):', missing.join(', '));
const added = names.filter(n => !order.includes(n));
if (added.length) console.log('[icons-build] новые иконки дописаны в конец:', added.join(', '));
const lines = [];
let compact = 0, raw = 0, warns = 0;
for (const name of names) {
const file = path.join(DIR, byName.get(name));
let text = '';
try { text = clean(fs.readFileSync(file, 'utf8')); }
catch (e) { console.error('[icons-build] не прочитан', file, e && e.message); process.exit(1); }
if (/<script/i.test(text)) {
console.error('[icons-build] <script> внутри иконки запрещён:', byName.get(name));
process.exit(1);
}
const parsed = rootOf(text);
if (!parsed) {
console.error('[icons-build] корень должен быть единственным <svg …>…</svg>:', byName.get(name));
process.exit(1);
}
const inner = parsed.inner.trim();
if (!inner) {
console.error('[icons-build] пустая иконка:', byName.get(name));
process.exit(1);
}
const attrs = normAttrs(dropSize(normAttrs(parsed.attrs)));
if (!/\bviewBox\s*=/i.test(attrs)) {
console.error('[icons-build] у корня обязателен viewBox (иначе icon(name, cls) не вставит class):', byName.get(name));
process.exit(1);
}
if (/#[0-9a-f]{3,8}\b/i.test(inner) && !/currentColor/i.test(inner)) {
console.warn('[icons-build] хардкод-цвет вместо currentColor — иконка не будет следовать теме:', byName.get(name));
warns++;
}
if (attrs === CANON_FILLED) { lines.push(`${name}: S(${jsStr(inner)}, true)`); compact++; }
else if (attrs === CANON_OUTLINE) { lines.push(`${name}: S(${jsStr(inner)})`); compact++; }
else { lines.push(`${name}: ${jsStr(`<svg ${attrs}>${inner}</svg>`)}`); raw++; }
}
const content = HEADER + '\n' + S_LINE + '\n'
+ 'export const icons = {\n' + lines.join(',\n') + '\n};\n'
+ ICON_FN + '\n';
if (CHECK) {
let cur = '';
try { cur = fs.readFileSync(OUT, 'utf8'); } catch (_) { cur = ''; }
if (cur === content) {
console.log(`[icons-build] синхронно: ${names.length} иконок (компактных ${compact}, полных ${raw})`);
return;
}
console.error('[icons-build] РАССИНХРОН: js/utils/icons.js не совпадает с icons/*.svg. Выполните: npm run icons:build');
process.exit(1);
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, content, 'utf8');
console.log(`[icons-build] js/utils/icons.js собран: ${names.length} иконок (компактных ${compact}, полных ${raw}, предупреждений ${warns})`);
}

try { main(); }
catch (e) { console.error('[icons-build] провал:', e); process.exit(1); }