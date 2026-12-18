/* ============================================================
ONYX · Нативные ресурсы. Папка android/ в .gitignore, поэтому
всё, что кладётся в res/, хранится в native-res/ и копируется
сюда после каждой регенерации платформы.
Заодно проверяет, что у сервиса воспроизведения объявлен
foregroundServiceType="mediaPlayback" (обязателен с Android 14).
Источник проверки — манифест нашего Kotlin-плагина OnyxPlayer.
НОВОЕ: до копирования валидируем XML-комментарии в native-res —
пара дефисов («--») внутри комментария ломает aapt/SAX на этапе
packageDebugResources (имена CSS-токенов в комментариях и т.п.).
Такой файл теперь валит шаг сразу с понятным сообщением, а не
доезжает до Gradle/CI.
Запуск: npm run native
============================================================ */
import fs from 'fs';
import path from 'path';

const root = process.cwd();
const src = path.join(root, 'native-res');
const androidDir = path.join(root, 'android');
const resDir = path.join(androidDir, 'app', 'src', 'main', 'res');

/** Файлы native-res, где комментарий содержит запрещённую пару дефисов. */
function badXmlComments(dir) {
  const bad = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.name.toLowerCase().endsWith('.xml')) continue;
      let xml = '';
      try { xml = fs.readFileSync(p, 'utf8'); }
      catch (err) { console.warn('[native] не прочитан', p, err && err.message); continue; }
      const re = /<!--([\s\S]*?)-->/g;
      let m;
      while ((m = re.exec(xml))) {
        if (m[1].includes('--')) { bad.push(path.relative(root, p)); break; }
      }
    }
  })(dir);
  return bad;
}

if (!fs.existsSync(src)) {
  console.warn('[native] нет папки native-res — нечего копировать');
} else {
  const bad = badXmlComments(src);
  if (bad.length) {
    console.error('[native] FAIL: «--» внутри XML-комментария (запрещено спецификацией XML):');
    bad.forEach(f => console.error('[native]   ' + f));
    console.error('[native] Исправьте комментарии (например, имена токенов без префикса) и повторите npm run native.');
    process.exit(1);
  }
  if (!fs.existsSync(androidDir)) {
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