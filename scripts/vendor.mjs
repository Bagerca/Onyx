/* ============================================================
ONYX · Вендоринг: копирует dist-файлы библиотек в js/vendor и
assets/ffmpeg, чтобы APK работал офлайн без CDN и без бандлера.
Каждая запись обязана иметь пару в import map (index.html).

ФИКС БАГА №1: у @capacitor/core 7.x НЕТ папки dist/esm —
есть только dist/index.js (готовый ESM-бандл). Копируем именно
его, иначе import map указывает на несуществующий файл и все
import('@capacitor/core') падают → локальные Kotlin-плагины
не регистрируются → тихая деградация до файлового пикера.

Также вендорим @capacitor/synapse (его импортирует Filesystem).
После копий — проверка критичных целей import map: если core
не скопировался, валим сборку, а не молчим.
============================================================ */
import fs from 'fs';
import path from 'path';

const root = process.cwd();

/* [источник, назначение] */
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
  /* core 7.x: единый ESM-бандл, НЕ dist/esm */
  ['node_modules/@capacitor/core/dist/index.js', 'js/vendor/capacitor/core/index.js'],
  ['node_modules/@capacitor/filesystem/dist/esm', 'js/vendor/capacitor/filesystem'],
  ['node_modules/@capacitor/share/dist/esm', 'js/vendor/capacitor/share'],
  ['node_modules/@capawesome/capacitor-file-picker/dist/esm', 'js/vendor/capacitor/file-picker']
];

/* Записи с несколькими кандидатами-источниками (первый существующий побеждает).
synapse у разных версий может лежать как dist/esm/ так и dist/index.js. */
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

function copyOne(from, to) {
  const src = path.join(root, from), dst = path.join(root, to);
  if (!fs.existsSync(src)) { console.warn('[vendor] пропущено (не установлено):', from); miss++; return false; }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
  console.log('[vendor] ✓', to);
  ok++;
  return true;
}

for (const [from, to] of copies) copyOne(from, to);

for (const m of multi) {
  let done = false;
  for (const c of m.candidates) {
    const src = path.join(root, c);
    if (fs.existsSync(src)) {
      const dst = path.join(root, m.to);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.cpSync(src, dst);
      console.log('[vendor] ✓', m.to, '(из', c + ')');
      ok++; done = true; break;
    }
  }
  if (!done) { console.warn('[vendor] пропущено (не установлено):', m.candidates.join(' | ')); miss++; }
}

console.log(`[vendor] готово: ${ok} скопировано, ${miss} пропущено`);

/* --- Проверка критичных целей import map --- */
const coreTarget = path.join(root, 'js/vendor/capacitor/core/index.js');
if (!fs.existsSync(coreTarget)) {
  console.error('[vendor] КРИТИЧНО: js/vendor/capacitor/core/index.js отсутствует.');
  console.error('[vendor] import map "@capacitor/core" будет битым → Kotlin-плагины не зарегистрируются.');
  console.error('[vendor] Выполните npm install и повторите npm run vendor.');
  process.exit(1);
}
const synapseTarget = path.join(root, 'js/vendor/capacitor/synapse/index.js');
if (!fs.existsSync(synapseTarget)) {
  console.warn('[vendor] ВНИМАНИЕ: synapse не скопирован — Filesystem в web/dev может не импортироваться. В APK это не критично (мост пробрасывает Filesystem нативно).');
}
console.log('[vendor] проверка import map пройдена (core на месте)');