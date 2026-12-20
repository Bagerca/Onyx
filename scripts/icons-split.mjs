// scripts/icons-split.mjs
/* ============================================================
ONYX · Разбор реестра иконок на отдельные SVG-исходники.
Запуск (один раз): npm run icons:split
Зачем: править иконку в изолированном файле удобно и безопасно,
а runtime обязан остаться ОДНИМ модулем (без бандлера 45 import
= 45 запросов в WebView). Поэтому исходники живут в icons/ в
КОРНЕ (build-web копирует только index.html/css/js/assets — в
APK они не попадают), а js/utils/icons.js собирается обратно
скриптом icons-build.mjs.
Как читает реестр: динамическим import самого icons.js. Модуль
чистый (S() + объектный литерал, без DOM на этапе загрузки),
поэтому Node получает ГОТОВЫЕ строки SVG — никакой regex-разбор
исходного текста, escaping и вложенные кавычки не страшны.
ЗАЩИТА ПРАВОК: существующий .svg не перезаписывается без
--force. Повторный запуск безопасен для ручной работы.
manifest.json хранит ПОРЯДОК ключей (стабильный diff сборки);
имена, которых ещё нет в реестре, сохраняются в хвосте.
============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const SRC = path.join(root, 'js', 'utils', 'icons.js');
const DIR = path.join(root, 'icons');
const MANIFEST = path.join(DIR, 'manifest.json');
const FORCE = process.argv.includes('--force');

const README = `# icons/ — источник правды иконок

Один файл = одна иконка. Имя файла = ключ реестра (\`play.svg\` → \`icon('play')\`).
Файл открывается в браузере/редакторе как обычная картинка.

## Workflow
1. правите \`icons/<имя>.svg\`;
2. \`npm run icons:build\` — пересобирает \`js/utils/icons.js\`;
3. \`npm run icons:check\` — проверяет, что реестр синхронен;
4. \`npm run sync\` — сборка (icons:build входит в неё автоматически).

\`js/utils/icons.js\` — ГЕНЕРИРУЕМЫЙ файл, вручную его не правят.

## Правила
- корень обязан быть \`<svg>\` с \`viewBox\` (иначе \`icon(name, cls)\`
  не сможет вставить class);
- цвет — \`currentColor\`: иконка наследует тему, хардкод-цвета
  сборщик подсвечивает предупреждением;
- каноническая обёртка (24-грид, stroke-2 либо filled) сжимается
  хелпером S(); любые другие атрибуты корня сохраняются полной
  строкой — сложные иконки не теряют ничего;
- новая иконка: положите \`icons/newName.svg\` (camelCase) и
  запустите сборку — она допишется в конец реестра;
- удаление файла убирает ключ; \`icon('ключ')\` уйдёт на fallback
  \`icons.info\` — проверьте потребителей перед удалением.

Папка не попадает в APK: build-web копирует только
index.html, css, js, assets.
`;

/** Разбор корня <svg …>…</svg> с учётом кавычек в атрибутах. */
function rootOf(s) {
const text = String(s || '').trim();
if (!/^<svg\b/i.test(text)) return null;
let i = 4, q = null;
for (; i < text.length; i++) {
const c = text[i];
if (q) { if (c === q) q = null; continue; }
if (c === '"' || c === "'") { q = c; continue; }
if (c === '>') break;
}
if (i >= text.length) return null;
const rest = text.slice(i + 1);
const close = rest.lastIndexOf('</svg');
if (close < 0) return null;
if (rest.slice(close).replace(/^<\/svg\s*>/i, '').trim()) return null;
return { attrs: text.slice(4, i), inner: rest.slice(0, close) };
}

async function main() {
if (!fs.existsSync(SRC)) {
console.error('[icons-split] не найден js/utils/icons.js — запустите из корня проекта');
process.exit(1);
}
const mod = await import(pathToFileURL(SRC).href);
const icons = mod && mod.icons;
if (!icons || typeof icons !== 'object') {
console.error('[icons-split] модуль не экспортирует объект icons');
process.exit(1);
}
const names = Object.keys(icons);
if (!names.length) {
console.error('[icons-split] реестр пуст — разбирать нечего');
process.exit(1);
}
fs.mkdirSync(DIR, { recursive: true });
let written = 0, skipped = 0, failed = 0;
for (const name of names) {
if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) {
console.error('[icons-split] ключ не годится для имени файла:', name);
failed++;
continue;
}
const svg = String(icons[name] || '').trim();
const parsed = rootOf(svg);
if (!parsed || !parsed.inner.trim()) {
console.error('[icons-split] не разобран SVG:', name);
failed++;
continue;
}
const file = path.join(DIR, name + '.svg');
if (fs.existsSync(file) && !FORCE) { skipped++; continue; }
fs.writeFileSync(file, svg + '\n', 'utf8');
written++;
}
/* Порядок: реестр первым, прежние «ожидающие» имена — в хвосте. */
let prev = [];
try {
const m = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
if (m && Array.isArray(m.order)) prev = m.order.filter(n => typeof n === 'string');
} catch (_) { /* манифеста ещё нет — это первый запуск */ }
const order = [...names, ...prev.filter(n => !names.includes(n))];
fs.writeFileSync(MANIFEST, JSON.stringify({ app: 'onyx', kind: 'icons', version: 1, order }, null, 2) + '\n', 'utf8');
const readmePath = path.join(DIR, 'README.md');
if (!fs.existsSync(readmePath)) fs.writeFileSync(readmePath, README, 'utf8');
console.log(`[icons-split] icons/: записано ${written}, сохранено без изменений ${skipped}, ошибок ${failed} (всего ключей ${names.length})`);
if (skipped && !FORCE) console.log('[icons-split] существующие файлы не тронуты — перезапись только с --force');
console.log('[icons-split] дальше: npm run icons:build (пересборка реестра из SVG)');
if (failed) process.exit(1);
}

main().catch(e => { console.error('[icons-split] провал:', e); process.exit(1); });