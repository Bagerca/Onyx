/* ============================================================
ONYX · Подготовка Android-проекта в CI.
1) разрешения в манифесте приложения;
2) миграция старых Capacitor-плагинов под AGP 8;
3) НОВОЕ: тёмная тема запуска (манифест + core-splashscreen);
4) СТРАХОВКА: локальные Kotlin-плагины обязаны быть подключены.
С флагом --require-plugins отсутствие = FAIL сборки, чтобы
битый APK больше никогда не уезжал в релиз.
Идемпотентно. Запуск: node scripts/ci-prepare-android.mjs

ЗАЧЕМ ПУНКТ 3: пользователь видит перед нашим сплэшем белую системную
загрузку с логотипом Capacitor. Её рисует тема активности
AppTheme.NoActionBarLaunch. Сами темы и цвета лежат в native-res и
приезжают через npm run native, но здесь мы ГАРАНТИРУЕМ две вещи,
без которых они не заработают:
· MainActivity реально ссылается на AppTheme.NoActionBarLaunch, а
  application на AppTheme (шаблон это делает, но правка не должна
  молча теряться при регенерации платформы);
· в app/build.gradle есть androidx.core:core-splashscreen — родитель
  Theme.SplashScreen и атрибуты windowSplashScreen* живут в нём.
  Версия литералом: переменная coreSplashScreenVersion объявлена не
  во всех шаблонах, ссылка на неё уронила бы Gradle.
============================================================ */
import fs from 'node:fs';
import path from 'node:path';

const MANIFEST = 'android/app/src/main/AndroidManifest.xml';
const SETTINGS = 'android/capacitor.settings.gradle';
const APP_GRADLE = 'android/app/build.gradle';
const TARGET_SDK = 35;
const REQUIRE_PLUGINS = process.argv.includes('--require-plugins');
const REQUIRED_PLUGINS = ['onyx-player', 'onyx-saf'];
const SPLASH_DEP = 'androidx.core:core-splashscreen:1.0.1';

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

/** Ставит/чинит атрибут android:theme у тега, если он там есть. */
function setTheme(tag, style) {
  if (/android:theme\s*=\s*"[^"]*"/.test(tag)) {
    return tag.replace(/android:theme\s*=\s*"[^"]*"/, `android:theme="${style}"`);
  }
  return tag.replace(/<(activity|application)\b/, `<$1 android:theme="${style}"`);
}

/**
 * MainActivity → AppTheme.NoActionBarLaunch, application → AppTheme.
 * Без этого тёмные темы из native-res просто не применяются.
 */
function ensureLaunchTheme() {
  if (!fs.existsSync(MANIFEST)) {
    console.warn('[ci-android] манифест не найден — тема запуска пропущена');
    return;
  }
  let xml;
  try { xml = fs.readFileSync(MANIFEST, 'utf8'); }
  catch (e) { console.error('[ci-android] манифест не прочитан:', e && e.message); process.exit(1); }
  const before = xml;

  const actRe = /<activity\b[^>]*android:name="[^"]*MainActivity"[^>]*>/;
  const act = xml.match(actRe);
  if (act) {
    const next = setTheme(act[0], '@style/AppTheme.NoActionBarLaunch');
    if (next !== act[0]) {
      xml = xml.replace(act[0], next);
      console.log('[ci-android] MainActivity → AppTheme.NoActionBarLaunch');
    } else {
      console.log('[ci-android] ✓ тема запуска MainActivity уже верная');
    }
  } else {
    console.warn('[ci-android] ВНИМАНИЕ: activity MainActivity не найдена — тему запуска ставит шаблон');
  }

  const appRe = /<application\b[^>]*>/;
  const app = xml.match(appRe);
  if (app) {
    const next = setTheme(app[0], '@style/AppTheme');
    if (next !== app[0]) {
      xml = xml.replace(app[0], next);
      console.log('[ci-android] application → AppTheme (тёмное окно до WebView)');
    }
  }

  if (xml !== before) {
    try { fs.writeFileSync(MANIFEST, xml); }
    catch (e) { console.error('[ci-android] манифест не записан:', e && e.message); process.exit(1); }
  }
}

/** Родитель Theme.SplashScreen и его атрибуты обязаны резолвиться. */
function ensureSplashScreenDep() {
  if (!fs.existsSync(APP_GRADLE)) {
    console.warn('[ci-android] app/build.gradle не найден — зависимость splashscreen пропущена');
    return;
  }
  let g;
  try { g = fs.readFileSync(APP_GRADLE, 'utf8'); }
  catch (e) { console.warn('[ci-android] app/build.gradle не прочитан:', e && e.message); return; }

  if (/core-splashscreen/.test(g)) {
    console.log('[ci-android] ✓ androidx.core:core-splashscreen уже подключён');
    return;
  }
  if (!/dependencies\s*\{/.test(g)) {
    console.error('[ci-android] FAIL: блок dependencies не найден в app/build.gradle.');
    console.error('[ci-android] Без core-splashscreen тема Theme.SplashScreen не соберётся.');
    process.exit(1);
  }
  g = g.replace(/dependencies\s*\{/, `dependencies {\n    implementation "${SPLASH_DEP}"`);
  try { fs.writeFileSync(APP_GRADLE, g); }
  catch (e) { console.error('[ci-android] app/build.gradle не записан:', e && e.message); process.exit(1); }
  console.log('[ci-android] + ' + SPLASH_DEP);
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
      g = g.replace(/android\s*\{/, `android {\n    namespace "${pkg}"`);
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

function assertLocalPlugins() {
  console.log('[ci-android] проверка локальных Kotlin-плагинов…');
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
  if (!fs.existsSync(SETTINGS)) {
    if (REQUIRE_PLUGINS) {
      console.error('[ci-android] FAIL: capacitor.settings.gradle не найден после cap sync.');
      process.exit(1);
    }
    console.warn('[ci-android] settings.gradle пока нет — проверка подключения пропущена.');
    return;
  }
  const settings = fs.readFileSync(SETTINGS, 'utf8');
  const missing = REQUIRED_PLUGINS.filter(p => !settings.includes(`:${p}`));
  if (missing.length) {
    console.error('[ci-android] FAIL: плагины не подключены в capacitor.settings.gradle: ' + missing.join(', '));
    console.error('[ci-android] Проверьте file:-зависимости в package.json:');
    console.error('[ci-android]   "onyx-player": "file:plugins/onyx-player"');
    console.error('[ci-android]   "onyx-saf": "file:plugins/onyx-saf"');
    console.error('[ci-android] Текущий settings.gradle:\n' + settings);
    process.exit(1);
  }
  REQUIRED_PLUGINS.forEach(p => console.log('[ci-android] ✓ подключён :' + p));
}

injectPermissions();
patchLegacyPlugins();
ensureLaunchTheme();
ensureSplashScreenDep();
assertLocalPlugins();
console.log('[ci-android] Android-проект готов к сборке' + (REQUIRE_PLUGINS ? ' (плагины подтверждены)' : ''));