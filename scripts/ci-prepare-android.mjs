/* ============================================================
ONYX · Подготовка Android-проекта в CI.
1) разрешения в манифесте приложения;
2) миграция старых Capacitor-плагинов под AGP 8;
3) ровное стартовое окно (тема активности + core-splashscreen);
4) НОВОЕ: устойчивость загрузки зависимостей и репозитории;
5) СТРАХОВКА: локальные Kotlin-плагины обязаны быть подключены.
С флагом --require-plugins отсутствие = FAIL сборки.
Идемпотентно. Запуск: node scripts/ci-prepare-android.mjs

ЗАЧЕМ ПУНКТ 4 (падение assembleDebug на загрузке артефакта):
в логе виден только хвост стека HttpResourceAccessor →
DefaultCacheAwareExternalResourceAccessor → downloadByCoords, то
есть Gradle не смог СКАЧАТЬ зависимость. Причина此类 отказа бывает
двух родов, и обе закрываются здесь:
· СЕТЬ/ТРОТТЛИНГ. Дефолтные таймауты Gradle короткие, а число
  попыток мало. Прописываем явные таймауты и retry-бюджет
  (org.gradle.internal.repository.max.tentatives / initial.backoff)
  в android/gradle.properties под маркером — повторный запуск
  скрипта блок не дублирует.
· РЕПОЗИТОРИИ. androidx.* живёт в google(); если в корне остался
  только mavenCentral(), резолв уходит в 404 и падает. Гарантируем
  наличие google() + mavenCentral() (добавляем allprojects-блок
  ТОЛЬКО когда mavenCentral() в корне отсутствует — аддитивно,
  существующие объявления не переписываем).
Версия core-splashscreen больше НЕ хардкодится вслепую: если
android/variables.gradle объявляет coreSplashScreenVersion, берём
её ($coreSplashScreenVersion) — иначе литерал. Так мы не создаём
вторую, конфликтующую версию того, что уже подключил Capacitor.
============================================================ */
import fs from 'node:fs';
import path from 'node:path';

const MANIFEST = 'android/app/src/main/AndroidManifest.xml';
const SETTINGS = 'android/capacitor.settings.gradle';
const APP_GRADLE = 'android/app/build.gradle';
const ROOT_GRADLE = 'android/build.gradle';
const VARIABLES = 'android/variables.gradle';
const GRADLE_PROPS = 'android/gradle.properties';
const TARGET_SDK = 35;
const REQUIRE_PLUGINS = process.argv.includes('--require-plugins');
const REQUIRED_PLUGINS = ['onyx-player', 'onyx-saf'];
const NET_MARK = '# onyx:ci-network';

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

/** Ставит/чинит атрибут android:theme у тега, если он там есть. */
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

/** Версия splashscreen: из variables.gradle, иначе безопасный литерал. */
function splashCoordinate() {
  const vars = readText(VARIABLES);
  if (vars && /coreSplashScreenVersion\s*=\s*['"][^'"]+['"]/.test(vars)) {
    return 'androidx.core:core-splashscreen:$coreSplashScreenVersion';
  }
  return 'androidx.core:core-splashscreen:1.0.1';
}

/** Родитель Theme.SplashScreen и его атрибуты обязаны резолвиться. */
function ensureSplashScreenDep() {
  const g0 = readText(APP_GRADLE);
  if (g0 == null) { console.warn('[ci-android] splashscreen-зависимость пропущена'); return; }
  if (/core-splashscreen/.test(g0)) {
    console.log('[ci-android] ✓ androidx.core:core-splashscreen уже подключён');
    return;
  }
  if (!/dependencies\s*\{/.test(g0)) {
    console.error('[ci-android] FAIL: блок dependencies не найден в app/build.gradle.');
    process.exit(1);
  }
  const coord = splashCoordinate();
  const g = g0.replace(/dependencies\s*\{/, `dependencies {\n    implementation "${coord}"`);
  writeText(APP_GRADLE, g);
  console.log('[ci-android] + ' + coord);
}

/**
 * Таймауты и retry-бюджет загрузки артефактов.
 * Пишем в gradle.properties проекта под маркером: повторный запуск
 * (в CI скрипт идёт до и после sync) блок не дублирует.
 */
function ensureGradleNetwork() {
  let props = readText(GRADLE_PROPS);
  if (props == null) props = '';
  if (props.includes(NET_MARK)) {
    console.log('[ci-android] ✓ сетевые настройки Gradle уже на месте');
    return;
  }
  const block = [
    '',
    NET_MARK,
    'systemProp.org.gradle.internal.http.connectionTimeout=120000',
    'systemProp.org.gradle.internal.http.socketTimeout=120000',
    'systemProp.org.gradle.internal.repository.max.tentatives=5',
    'systemProp.org.gradle.internal.repository.initial.backoff=1000',
    ''
  ].join('\n');
  writeText(GRADLE_PROPS, props.replace(/\s*$/, '') + '\n' + block);
  console.log('[ci-android] + таймауты 120с и 5 попыток загрузки зависимостей');
}

/** google() обязателен: androidx.* не живёт в mavenCentral(). */
function ensureRepositories() {
  const g0 = readText(ROOT_GRADLE);
  if (g0 == null) { console.warn('[ci-android] корневой build.gradle не прочитан — репозитории пропущены'); return; }
  const hasGoogle = /\bgoogle\s*\(\s*\)/.test(g0);
  const hasCentral = /\bmavenCentral\s*\(\s*\)/.test(g0);
  if (hasGoogle && hasCentral) {
    console.log('[ci-android] ✓ репозитории google() + mavenCentral() объявлены');
    return;
  }
  /* Аддитивно: существующие объявления не переписываем. */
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
ensureGradleNetwork();
ensureRepositories();
assertLocalPlugins();
console.log('[ci-android] Android-проект готов к сборке' + (REQUIRE_PLUGINS ? ' (плагины подтверждены)' : ''));