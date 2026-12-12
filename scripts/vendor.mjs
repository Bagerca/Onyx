/* ============================================================
ONYX · Вендоринг: копирует dist-файлы библиотек в js/vendor и
assets/ffmpeg, чтобы APK работал офлайн без CDN и без бандлера.
Каждая запись обязана иметь пару в import map (index.html).
Запуск: npm run vendor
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
['node_modules/@capacitor/core/dist/esm', 'js/vendor/capacitor/core'],
['node_modules/@capacitor/filesystem/dist/esm', 'js/vendor/capacitor/filesystem'],
['node_modules/@capacitor/share/dist/esm', 'js/vendor/capacitor/share'],
['node_modules/@capawesome/capacitor-file-picker/dist/esm', 'js/vendor/capacitor/file-picker'],
['node_modules/@capgo/native-audio/dist/esm', 'js/vendor/capacitor/native-audio'],
['node_modules/@capgo/capacitor-media-session/dist/esm', 'js/vendor/capacitor/media-session'],
['node_modules/@capacitor/local-notifications/dist/esm', 'js/vendor/capacitor/local-notifications'],
['node_modules/capacitor-scoped-storage/dist/esm', 'js/vendor/capacitor/scoped-storage']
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
console.log(`[vendor] готово: ${ok} скопировано, ${miss} пропущено`);
if (miss) console.warn('[vendor] часть библиотек отсутствует — в браузер будет использован CDN-fallback. Выполните npm install и повторите.');