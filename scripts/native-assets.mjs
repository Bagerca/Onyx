/* ============================================================
ONYX · Нативные ресурсы. Папка android/ в .gitignore, поэтому
всё, что кладётся в res/, хранится в native-res/ и копируется
сюда после каждой регенерации платформы.
Заодно проверяет, что у сервиса воспроизведения объявлен
foregroundServiceType="mediaPlayback" (обязателен с Android 14).
Источник проверки — манифест нашего Kotlin-плагина OnyxPlayer.
Запуск: npm run native
============================================================ */
import fs from 'fs';
import path from 'path';

const root = process.cwd();
const src = path.join(root, 'native-res');
const androidDir = path.join(root, 'android');
const resDir = path.join(androidDir, 'app', 'src', 'main', 'res');

if (!fs.existsSync(src)) {
  console.warn('[native] нет папки native-res — нечего копировать');
} else if (!fs.existsSync(androidDir)) {
  console.warn('[native] android/ ещё не создан. Выполните: npx cap add android, затем npm run native');
} else {
  fs.mkdirSync(resDir, { recursive: true });
  fs.cpSync(src, resDir, { recursive: true });
  const files = [];
  (function walk(dir, prefix) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? prefix + '/' + e.name : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), rel); else files.push(rel);
    }
  })(src, '');
  files.forEach(f => console.log('[native] ✓ res/' + f));
}

/* --- Проверка типа foreground-сервиса у нашего плагина --- */
const manifests = [
  path.join(root, 'plugins', 'onyx-player', 'android', 'src', 'main', 'AndroidManifest.xml'),
  path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml')
];
let declared = false, checked = 0;
for (const m of manifests) {
  if (!fs.existsSync(m)) continue;
  checked++;
  const xml = fs.readFileSync(m, 'utf8');
  if (/foregroundServiceType\s*=\s*"[^"]*mediaPlayback/.test(xml)) declared = true;
}
if (!checked) console.warn('[native] манифесты не найдены — проверка foregroundServiceType пропущена');
else if (declared) console.log('[native] ✓ foregroundServiceType="mediaPlayback" объявлен');
else console.warn(
  '[native] ВНИМАНИЕ: foregroundServiceType="mediaPlayback" не найден.\n' +
  'На Android 14+ запуск сервиса упадёт. Проверьте\n' +
  'plugins/onyx-player/android/src/main/AndroidManifest.xml:\n' +
  '  <service android:name="com.onyx.player.PlaybackService"\n' +
  '           android:foregroundServiceType="mediaPlayback" android:exported="true" />\n' +
  'Точное имя сервиса смотрите в merged-манифесте после сборки.'
);