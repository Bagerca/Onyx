// scripts/sync-vendor.mjs
/* ============================================================
   ONYX · Комплектация vendor/ffmpeg + зеркала в www/ и android.
   Запуск: node scripts/sync-vendor.mjs
   Источник: node_modules/@ffmpeg/ffmpeg/dist/esm
             node_modules/@ffmpeg/core/dist/esm (single-thread)
   Копирует ВСЕ .js пакета-обёртки (worker импортирует соседей:
   const.js, errors.js, utils.js, types.js, classes.js) + ядро.
   ============================================================ */
import { mkdir, copyFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC_PKG = path.join(ROOT, 'node_modules', '@ffmpeg', 'ffmpeg', 'dist', 'esm');
const SRC_CORE = path.join(ROOT, 'node_modules', '@ffmpeg', 'core', 'dist', 'esm');
const TARGETS = [
  path.join(ROOT, 'vendor', 'ffmpeg'),
  path.join(ROOT, 'www', 'vendor', 'ffmpeg'),
  path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'public', 'vendor', 'ffmpeg'),
];
const REQUIRED = [
  'index.js', 'classes.js', 'const.js', 'errors.js', 'utils.js', 'types.js',
  'worker.js', 'ffmpeg-core.js', 'ffmpeg-core.wasm',
];

async function main() {
  console.log('[vendor] источник ffmpeg:', SRC_PKG);
  console.log('[vendor] источник core:  ', SRC_CORE);
  if (!existsSync(SRC_PKG) || !existsSync(SRC_CORE)) {
    console.error('[vendor] Нет node_modules. Выполни:');
    console.error('  npm install --save-dev @ffmpeg/ffmpeg@0.12.10 @ffmpeg/core@0.12.6');
    process.exit(1);
  }

  const jsFiles = (await readdir(SRC_PKG)).filter(f => f.endsWith('.js'));
  const files = [
    ...jsFiles.map(f => ({ from: path.join(SRC_PKG, f), name: f })),
    { from: path.join(SRC_CORE, 'ffmpeg-core.js'), name: 'ffmpeg-core.js' },
    { from: path.join(SRC_CORE, 'ffmpeg-core.wasm'), name: 'ffmpeg-core.wasm' },
  ];

  const missing = REQUIRED.filter(n => !files.some(f => f.name === n));
  if (missing.length) {
    console.error('[vendor] В пакетах нет файлов:', missing.join(', '), '— проверь версии пакетов.');
    process.exit(1);
  }

  for (const target of TARGETS) {
    await mkdir(target, { recursive: true });
    for (const f of files) {
      if (!existsSync(f.from)) {
        console.error('[vendor] Файл пропал из пакета:', f.from);
        process.exit(1);
      }
      await copyFile(f.from, path.join(target, f.name));
    }
    const sizes = [];
    for (const n of REQUIRED) {
      const s = await stat(path.join(target, n));
      sizes.push(n + '=' + s.size);
    }
    console.log('[vendor] готово:', target);
    console.log('[vendor]   ' + sizes.join(' '));
  }
  console.log('[vendor] FFmpeg укомплектован во всех копиях веба.');
  console.log('[vendor] Перезапусти Live Server и сделай hard reload (Ctrl+Shift+R).');
}

main().catch(e => { console.error('[vendor] ошибка:', e); process.exit(1); });