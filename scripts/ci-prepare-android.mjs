/* ============================================================
ONYX · Подготовка Android-проекта в CI.
1) разрешения в манифесте приложения;
2) миграция старых Capacitor-плагинов под AGP 8;
3) ровное стартовое окно: тема активности в манифесте;
4) устойчивость загрузки зависимостей и репозитории;
5) СТРАХОВКА: локальные Kotlin-плагины обязаны быть подключены.
С флагом --require-plugins отсутствие = FAIL сборки.
Идемпотентно. Запуск: node scripts/ci-prepare-android.mjs

ИЗМЕНЕНО: ИНЖЕКТ core-splashscreen УДАЛЁН.
Прежняя версия добавляла implementation androidx.core:core-splashscreen,
потому что темы наследовали Theme.SplashScreen. Это создавало две
проблемы сразу: лишнюю зависимость (лишний сетевой резолв в CI) и
детерминированный отказ линковки ресурсов, если атрибуты/родитель не
видны модулю app. Теперь native-res/values/styles.xml опирается
ТОЛЬКО на AppCompat, а Android 12+ обслуживают платформенные атрибуты
android:windowSplashScreen* в values-v31 (compileSdk 35). Библиотека
splashscreen не нужна вовсе — inject убран, а native-assets.mjs
валидирует, что темы на неё не ссылаются.

Пункт 4 закрывает сетевой класс отказов: явные таймауты Gradle и
retry-бюджет загрузки артефактов, плюс достаточный heap для AGP 8 и
Kotlin (прежние 1536m вызывали GC-трэшинг на шестиминутной сборке).
Репозитории: androidx.* живёт в google(); если в корне остался только
mavenCentral(), резолв уходит в 404. Блок добавляется аддитивно и
только когда чего-то не хватает.
============================================================ */
import fs from 'node:fs';
import path from 'node:path';

const MANIFEST = 'android/app/src/main/AndroidManifest.xml';
const SETTINGS = 'android/capacitor.settings.gradle';
const ROOT_GRADLE = 'android/build.gradle';
const GRADLE_PROPS = 'android/gradle.properties';
const TARGET_SDK = 35;
const REQUIRE_PLUGINS = process.argv.includes('--require-plugins');
const REQUIRED_PLUGINS = ['onyx-player', 'onyx-saf'];
const ENV_MARK = '# onyx:ci-env';
const JVM_ARGS = 'org.gradle.jvmargs=-Xmx3g -XX:MaxMetaspaceSize=1g -Dfile.encoding=UTF-8';

const PERMS = [
  ['android.permission.INTERNET', ''],
  ['android.permission.READ_MEDIA_AUDIO', ''],
  ['android.permission.READ_EXTERNAL_STORAGE', ' android:maxSdkVersion="32"'],
  ['android.permission.FOREGROUND_SERVICE', ''],
  ['android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK', ''],
  ['android.permission.POST_NOTIFICATIONS', ''],
  ['android.permission.WAKE_LOCK', '']
];

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (e) { console.warn('[ci-android] не прочитан', file, e && e.message); return null; }
}
function writeText(file, text) {
  try { fs.writeFileSync(file, text); return true; }
  catch (e) { console.error('[ci-android] не записан', file, e && e.message); process.exit(1); }
}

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
  writeText(MANIFEST, xml);
  missing.forEach(([n]) => console.log('[ci-android] + ' + n));
}

function setTheme(tag, style) {
  if (/android:theme\s*=\s*"[^"]*"/.test(tag)) {
    return tag.replace(/android:theme\s*=\s*"[^"]*"/, `android:theme="${style}"`);
  }
  return tag.replace(/<(activity|application)\b/, `<$1 android:theme="${style}"`);
}

/** MainActivity → AppTheme.NoActionBarLaunch, application → AppTheme. */
function ensureLaunchTheme() {
  const xml0 = readText(MANIFEST);
  if (xml0 == null) { console.warn('[ci-android] тема запуска пропущена'); return; }
  let xml = xml0;

  const act = xml.match(/<activity\b[^>]*android:name="[^"]*MainActivity"[^>]*>/);
  if (act) {
    const next = setTheme(act[0], '@style/AppTheme.NoActionBarLaunch');
    if (next !== act[0]) {
      xml = xml.replace(act[0], next);
      console.log('[ci-android] MainActivity → AppTheme.NoActionBarLaunch');
    } else {
      console.log('[ci-android] ✓ тема запуска MainActivity уже верная');
    }
  } else {
    console.warn('[ci-android] ВНИМАНИЕ: activity MainActivity не найдена — тему ставит шаблон');
  }

  const app = xml.match(/<application\b[^>]*>/);
  if (app) {
    const next = setTheme(app[0], '@style/AppTheme');
    if (next !== app[0]) {
      xml = xml.replace(app[0], next);
      console.log('[ci-android] application → AppTheme');
    }
  }
  if (xml !== xml0) writeText(MANIFEST, xml);
}

/** Таймауты, retry-бюджет загрузки и heap. Идемпотентно по маркеру. */
function ensureGradleEnv() {
  let props = readText(GRADLE_PROPS);
  if (props == null) props = '';
  if (props.includes(ENV_MARK)) {
    console.log('[ci-android] ✓ окружение Gradle уже настроено');
    return;
  }
  /* Прежний jvmargs заменяем, а не дублируем: последний ключ в
     properties победил бы, но два источника путают диагностику. */
  if (/^\s*org\.gradle\.jvmargs\s*=.*$/m.test(props)) {
    props = props.replace(/^\s*org\.gradle\.jvmargs\s*=.*$/m, JVM_ARGS);
  } else {
    props = props.replace(/\s*$/, '') + '\n' + JVM_ARGS + '\n';
  }
  const block = [
    '',
    ENV_MARK,
    'systemProp.org.gradle.internal.http.connectionTimeout=120000',
    'systemProp.org.gradle.internal.http.socketTimeout=120000',
    'systemProp.org.gradle.internal.repository.max.tentatives=3',
    'systemProp.org.gradle.internal.repository.initial.backoff=1000',
    'org.gradle.parallel=true',
    'org.gradle.caching=true',
    ''
  ].join('\n');
  writeText(GRADLE_PROPS, props.replace(/\s*$/, '') + '\n' + block);
  console.log('[ci-android] + таймауты 120с, 3 попытки загрузки, heap 3g, parallel+caching');
}

/** google() обязателен: androidx.* не живёт в mavenCentral(). */
function ensureRepositories() {
  const g0 = readText(ROOT_GRADLE);
  if (g0 == null) { console.warn('[ci-android] корневой build.gradle не прочитан — репозитории пропущены'); return; }
  if (/\bgoogle\s*\(\s*\)/.test(g0) && /\bmavenCentral\s*\(\s*\)/.test(g0)) {
    console.log('[ci-android] ✓ репозитории google() + mavenCentral() объявлены');
    return;
  }
  const block = [
    '',
    '// onyx:ci-repositories — androidx.* резолвится из google()',
    'allprojects {',
    '    repositories {',
    '        google()',
    '        mavenCentral()',
    '    }',
    '}',
    ''
  ].join('\n');
  writeText(ROOT_GRADLE, g0.replace(/\s*$/, '') + '\n' + block);
  console.log('[ci-android] + allprojects repositories { google(); mavenCentral() }');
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
    console.error('[ci-android] FAIL: плагины не подключены: ' + missing.join(', '));
    console.error('[ci-android] Текущий settings.gradle:\n' + settings);
    process.exit(1);
  }
  REQUIRED_PLUGINS.forEach(p => console.log('[ci-android] ✓ подключён :' + p));
}

injectPermissions();
patchLegacyPlugins();
ensureLaunchTheme();
ensureGradleEnv();
ensureRepositories();
assertLocalPlugins();
console.log('[ci-android] Android-проект готов к сборке' + (REQUIRE_PLUGINS ? ' (плагины подтверждены)' : ''));