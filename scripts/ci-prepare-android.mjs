/* ============================================================
ONYX · Подготовка Android-проекта в CI.
Папка android/ в .gitignore и генерируется заново на каждом
билде, поэтому всё чинится скриптом, а не руками:
1) разрешения в манифесте приложения;
2) миграция старых Capacitor-плагинов под AGP 8;
3) СТРАХОВКА (баг №2): проверка, что локальные Kotlin-плагины
   onyx-player и onyx-saf реально подключены в
   capacitor.settings.gradle. С флагом --require-plugins
   отсутствующий плагин = FAIL сборки (битый APK не уедет в релиз).
Идемпотентно. Запуск: node scripts/ci-prepare-android.mjs
============================================================ */
import fs from 'node:fs';
import path from 'node:path';

const MANIFEST = 'android/app/src/main/AndroidManifest.xml';
const SETTINGS = 'android/capacitor.settings.gradle';
const TARGET_SDK = 35;
const REQUIRE_PLUGINS = process.argv.includes('--require-plugins');
const REQUIRED_PLUGINS = ['onyx-player', 'onyx-saf'];

const PERMS = [
  ['android.permission.INTERNET', ''],
  ['android.permission.READ_MEDIA_AUDIO', ''],
  ['android.permission.READ_EXTERNAL_STORAGE', ' android:maxSdkVersion="32"'],
  ['android.permission.FOREGROUND_SERVICE', ''],
  ['android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK', ''],
  ['android.permission.POST_NOTIFICATIONS', ''],
  ['android.permission.WAKE_LOCK', '']
];

function injectPermissions() {
  if (!fs.existsSync(MANIFEST)) {
    console.error('[ci-android] манифест не найден — сначала npx cap add android');
    process.exit(1);
  }
  let xml = fs.readFileSync(MANIFEST, 'utf8');
  const missing = PERMS.filter(([name]) => !xml.includes(`"${name}"`));
  if (!missing.length) { console.log('[ci-android] разрешения уже на месте'); return; }
  if (!/<application/.test(xml)) { console.error('[ci-android] тег <application> не найден'); process.exit(1); }
  const block = missing.map(([n, extra]) => `    <uses-permission android:name="${n}"${extra} />`).join('\n');
  xml = xml.replace('<application', block + '\n<application');
  fs.writeFileSync(MANIFEST, xml);
  missing.forEach(([n]) => console.log('[ci-android] + ' + n));
}

function patchLegacyPlugins() {
  if (!fs.existsSync(SETTINGS)) { console.warn('[ci-android] capacitor.settings.gradle нет — патч плагинов пропущен'); return; }
  const androidDir = path.resolve('android');
  const settings = fs.readFileSync(SETTINGS, 'utf8');
  const re = /project\('(:[^']+)'\)\.projectDir\s*=\s*new File\('([^']+)'\)/g;
  let m, patched = 0, total = 0;
  while ((m = re.exec(settings))) {
    const moduleName = m[1];
    const dir = path.resolve(androidDir, m[2]);
    const gradlePath = path.join(dir, 'build.gradle');
    if (!fs.existsSync(gradlePath)) continue;
    total++;
    const manifestPath = path.join(dir, 'src', 'main', 'AndroidManifest.xml');
    let pkg = null;
    if (fs.existsSync(manifestPath)) {
      const pm = fs.readFileSync(manifestPath, 'utf8').match(/package\s*=\s*"([^"]+)"/);
      if (pm) pkg = pm[1];
    }
    let g = fs.readFileSync(gradlePath, 'utf8');
    const before = g;
    if (pkg && !/\bnamespace\s*=?\s*['"]/.test(g)) {
      g = g.replace(/android\s*\{/, `android {\nnamespace "${pkg}"`);
    }
    g = g.replace(/jcenter\(\)/g, 'mavenCentral()');
    g = g.replace(/\blintOptions\b/g, 'lint');
    g = g.replace(/^[ \t]*buildToolsVersion.*$/gm, '');
    g = g.replace(/compileSdkVersion\s+(\d+)/g, (s, n) => (Number(n) < TARGET_SDK ? 'compileSdkVersion ' + TARGET_SDK : s));
    g = g.replace(/compileSdk\s+(\d+)/g, (s, n) => (Number(n) < TARGET_SDK ? 'compileSdk ' + TARGET_SDK : s));
    if (g !== before) { fs.writeFileSync(gradlePath, g); patched++; console.log('[ci-android] patched ' + moduleName); }
    if (pkg && fs.existsSync(manifestPath)) {
      const mf = fs.readFileSync(manifestPath, 'utf8');
      const clean = mf.replace(/\s+package\s*=\s*"[^"]+"/, '');
      if (clean !== mf) { fs.writeFileSync(manifestPath, clean); console.log('[ci-android] manifest package снят: ' + moduleName); }
    }
  }
  console.log(`[ci-android] плагинов проверено: ${total}, пропатчено: ${patched}`);
}

/* --- Страховка: локальные Kotlin-плагины обязаны быть в сборке --- */
function assertLocalPlugins() {
  console.log('[ci-android] проверка локальных Kotlin-плагинов…');
  /* 1) исходники на месте? */
  for (const p of REQUIRED_PLUGINS) {
    const gradle = path.join('plugins', p, 'android', 'build.gradle');
    const pkg = path.join('plugins', p, 'package.json');
    if (!fs.existsSync(gradle) || !fs.existsSync(pkg)) {
      console.error(`[ci-android] FAIL: нет исходников плагина ${p} (${gradle}).`);
      console.error('[ci-android] Убедитесь, что папка plugins/ закоммичена в репозиторий.');
      process.exit(1);
    }
    console.log('[ci-android] ✓ исходники ' + p);
  }
  /* 2) подключены в settings.gradle? */
  if (!fs.existsSync(SETTINGS)) {
    if (REQUIRE_PLUGINS) {
      console.error('[ci-android] FAIL: capacitor.settings.gradle не найден после cap sync.');
      process.exit(1);
    }
    console.warn('[ci-android] settings.gradle пока нет — проверка подключения пропущена (запустите с --require-plugins после cap sync).');
    return;
  }
  const settings = fs.readFileSync(SETTINGS, 'utf8');
  const missing = REQUIRED_PLUGINS.filter(p => !settings.includes(`:${p}`));
  if (missing.length) {
    console.error('[ci-android] FAIL: плагины не подключены в capacitor.settings.gradle: ' + missing.join(', '));
    console.error('[ci-android] Проверьте, что в package.json есть file:-зависимости:');
    console.error('[ci-android]   "onyx-player": "file:plugins/onyx-player"');
    console.error('[ci-android]   "onyx-saf": "file:plugins/onyx-saf"');
    console.error('[ci-android] и что npm install отработал без ошибок. Текущий settings.gradle:');
    console.error(settings);
    process.exit(1);
  }
  REQUIRED_PLUGINS.forEach(p => console.log('[ci-android] ✓ подключён :' + p));
}

injectPermissions();
patchLegacyPlugins();
assertLocalPlugins();
console.log('[ci-android] Android-проект готов к сборке' + (REQUIRE_PLUGINS ? ' (плагины подтверждены)' : ''));