/* ============================================================
ONYX · Вендоринг библиотек в js/vendor и assets/ffmpeg.
ВАЖНО: у @capacitor/core 7.x НЕТ папки dist/esm — только
dist/index.js (готовый ESM-бандл). Копируем его, иначе
import map битый и локальные Kotlin-плагины не регистрируются.
@capacitor/synapse нужен импортом внутри Filesystem.
НОВОЕ: @capacitor/app — системная кнопка Back (backButtonService);
копируем dist/esm как остальные плагины, import map знает путь.
После копий — проверка критичной цели: нет core → FAIL сборки.
============================================================ */
import fs from 'fs';
import path from 'path';

const root = process.cwd();

const copies = [
  ['node_modules/jsmediatags/dist/jsmediatags.min.js', 'js/vendor/jsmediatags.min.js'],
  ['node_modules/browser-id3-writer/dist/browser-id3-writer.js', 'js/vendor/browser-id3-writer.js'],
  ['node_modules/wavesurfer.js/dist/wavesurfer.esm.js', 'js/vendor/wavesurfer.esm.js'],
  ['node_modules/wavesurfer.js/dist/plugins', 'js/vendor/plugins'],
  ['node_modules/@ffmpeg/ffmpeg/dist/esm', 'js/vendor/ffmpeg'],
  ['node_modules/@ffmpeg/util/dist/esm', 'js/vendor/util'],
  ['node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.js', 'assets/ffmpeg/ffmpeg-core.js'],
  ['node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.wasm', 'assets/ffmpeg/ffmpeg-core.wasm'],
  ['node_modules/tslib/tslib.es6.mjs', 'js/vendor/tslib.es6.mjs'],
  ['node_modules/@capacitor/core/dist/index.js', 'js/vendor/capacitor/core/index.js'],
  ['node_modules/@capacitor/app/dist/esm', 'js/vendor/capacitor/app'],
  ['node_modules/@capacitor/filesystem/dist/esm', 'js/vendor/capacitor/filesystem'],
  ['node_modules/@capacitor/share/dist/esm', 'js/vendor/capacitor/share'],
  ['node_modules/@capawesome/capacitor-file-picker/dist/esm', 'js/vendor/capacitor/file-picker']
];

const multi = [
  {
    to: 'js/vendor/capacitor/synapse/index.js',
    candidates: [
      'node_modules/@capacitor/synapse/dist/esm/index.js',
      'node_modules/@capacitor/synapse/dist/index.js'
    ]
  }
];

let ok = 0, miss = 0;
for (const [from, to] of copies) {
  const src = path.join(root, from), dst = path.join(root, to);
  if (!fs.existsSync(src)) { console.warn('[vendor] пропущено (не установлено):', from); miss++; continue; }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
  console.log('[vendor] ✓', to);
  ok++;
}
for (const m of multi) {
  let done = false;
  for (const c of m.candidates) {
    const src = path.join(root, c);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(root, m.to);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(src, dst);
    console.log('[vendor] ✓', m.to, '(из', c + ')');
    ok++; done = true; break;
  }
  if (!done) { console.warn('[vendor] пропущено:', m.candidates.join(' | ')); miss++; }
}
console.log(`[vendor] готово: ${ok} скопировано, ${miss} пропущено`);

if (!fs.existsSync(path.join(root, 'js/vendor/capacitor/core/index.js'))) {
  console.error('[vendor] КРИТИЧНО: js/vendor/capacitor/core/index.js отсутствует — import map будет битым.');
  console.error('[vendor] Выполните npm install и повторите npm run vendor.');
  process.exit(1);
}
if (!fs.existsSync(path.join(root, 'js/vendor/capacitor/synapse/index.js'))) {
  console.warn('[vendor] ВНИМАНИЕ: synapse не скопирован — Filesystem в web/dev может не импортироваться.');
}
if (!fs.existsSync(path.join(root, 'js/vendor/capacitor/app/index.js'))) {
  console.warn('[vendor] ВНИМАНИЕ: @capacitor/app не скопирован — системная кнопка Back в APK работать не будет. Выполните npm install.');
}
console.log('[vendor] проверка import map пройдена');