/* ============================================================
ONYX · Нативные ресурсы. Папка android/ в .gitignore, поэтому
всё, что кладётся в res/, хранится в native-res/ и копируется
сюда после каждой регенерации платформы.
Заодно проверяет, что у сервиса воспроизведения объявлен
foregroundServiceType="mediaPlayback" (обязателен с Android 14).

ЧТО ДЕЛАЕТ СКРИПТ (порядок важен):
1) валидация XML комментариев в native-res: пара дефисов внутри
   комментария ломает aapt/SAX на этапе packageDebugResources;
2) ЧИСТКА чужих и устаревших стартовых картинок во всех drawable*
   каталогах платформы:
   · splash.* — белая заглушка шаблона Capacitor с её логотипом
     (в drawable-land/port она ещё и побеждает по квалификатору);
   · onyx_splash*.xml КРОМЕ onyx_splash_blank.xml — следы прежней
     итерации, когда системное окно рисовало знак и ауру;
3) копирование native-res → res (устаревшее ИСКЛЮЧАЕТСЯ из копии,
   источник правды скрипт не мутирует);
4) ВАЛИДАЦИЯ ТЕМ ЗАПУСКА. Новое и главное: styles.xml не должен
   ссылаться на Theme.SplashScreen и на атрибуты windowSplashScreen
   БЕЗ префикса android. И родитель, и эти атрибуты принадлежат
   артефакту androidx.core:core-splashscreen; если он не виден модулю
   app на этапе линковки ресурсов, aapt2 валит processDebugResources
   («resource style/Theme.SplashScreen not found», «style attribute
   attr/windowSplashScreenBackground not found»). Такой отказ
   ДЕТЕРМИНИРОВАННЫЙ — повтор сборки его не лечит, поэтому ловим
   его здесь, за секунду, а не через шесть минут Gradle.
   Разрешены только AppCompat-родители и платформенные атрибуты
   android:windowSplashScreen* в values-v31 (compileSdk 35).
Скрипт идемпотентен: повторный запуск (в CI он идёт до и после
cap sync) ничего не ломает и ничего не дублирует.

Запуск: npm run native
============================================================ */
import fs from 'fs';
import path from 'path';

const root = process.cwd();
const src = path.join(root, 'native-res');
const androidDir = path.join(root, 'android');
const resDir = path.join(androidDir, 'app', 'src', 'main', 'res');

/* Ресурсы, без которых ровное стартовое окно не работает. */
const REQUIRED = [
  'values/colors.xml',
  'values/styles.xml',
  'values-v31/styles.xml',
  'drawable/onyx_splash_blank.xml',
];

/* Устаревшие файлы прежней итерации сплэша (знак + аура в системном
   окне). Пути относительно native-res, в нижнем регистре. */
const OBSOLETE = new Set([
  'drawable/onyx_splash.xml',
  'drawable/onyx_splash_aura.xml',
  'drawable/onyx_splash_icon.xml',
  'drawable/onyx_splash_mark.xml',
  'drawable/onyx_splash_brand.xml',
]);

const CAPACITOR_SPLASH = /^splash(\.9)?\.(png|jpg|jpeg|webp|xml)$/i;
const LEGACY_ONYX_SPLASH = /^onyx_splash(?!_blank\.xml$).*\.xml$/i;

function relOf(p) {
  return path.relative(src, p).split(path.sep).join('/').toLowerCase();
}
function isObsolete(p) { return OBSOLETE.has(relOf(p)); }

/** Файлы native-res, где комментарий содержит запрещённую пару дефисов. */
function badXmlComments(dir) {
  const bad = [];
  (function walk(d) {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); }
    catch (e) { console.warn('[native] каталог не прочитан:', d, e && e.message); return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.name.toLowerCase().endsWith('.xml')) continue;
      if (isObsolete(p)) continue;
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

function drawableDirs(res) {
  const out = [];
  let entries;
  try { entries = fs.readdirSync(res, { withFileTypes: true }); }
  catch (e) { console.warn('[native] res не прочитан:', res, e && e.message); return out; }
  for (const d of entries) {
    if (!d.isDirectory() || !/^drawable/i.test(d.name)) continue;
    const dir = path.join(res, d.name);
    let files;
    try { files = fs.readdirSync(dir); }
    catch (e) { console.warn('[native] каталог не прочитан:', dir, e && e.message); continue; }
    out.push({ name: d.name, dir, files });
  }
  return out;
}

function purgeLegacySplash(res) {
  const removed = [];
  for (const { dir, files } of drawableDirs(res)) {
    for (const f of files) {
      if (!CAPACITOR_SPLASH.test(f) && !LEGACY_ONYX_SPLASH.test(f)) continue;
      const p = path.join(dir, f);
      try { fs.rmSync(p, { force: true }); removed.push(path.relative(root, p)); }
      catch (e) { console.warn('[native] не удалось убрать стартовую картинку:', p, e && e.message); }
    }
  }
  return removed;
}

function legacySplashLeft(res) {
  const left = [];
  for (const { name, files } of drawableDirs(res)) {
    for (const f of files) {
      if (CAPACITOR_SPLASH.test(f) || LEGACY_ONYX_SPLASH.test(f)) left.push(name + '/' + f);
    }
  }
  return left;
}

function obsoleteInSource() {
  const out = [];
  for (const rel of OBSOLETE) if (fs.existsSync(path.join(src, rel))) out.push('native-res/' + rel);
  return out.sort();
}

/**
 * Валидация тем запуска: только AppCompat-родители и платформенные
 * атрибуты. Любая ссылка на библиотеку splashscreen = будущий отказ
 * линковки ресурсов, который не лечится повтором сборки.
 */
function validateLaunchThemes(res) {
  const problems = [];
  const files = ['values/styles.xml', 'values-v31/styles.xml'];
  for (const rel of files) {
    const p = path.join(res, rel);
    let xml = '';
    try { xml = fs.readFileSync(p, 'utf8'); }
    catch (e) { problems.push(rel + ': не прочитан (' + (e && e.message) + ')'); continue; }
    /* Комментарии не проверяем: там имена атрибутов обсуждаются текстом. */
    const code = xml.replace(/<!--[\s\S]*?-->/g, '');

    if (/parent\s*=\s*"Theme\.SplashScreen/.test(code)) {
      problems.push(rel + ': parent="Theme.SplashScreen" требует androidx.core:core-splashscreen');
    }
    /* Атрибут БЕЗ префикса android: windowSplashScreenBackground и родня. */
    if (/<item\s+name\s*=\s*"(?!android:)(windowSplashScreen|postSplashScreenTheme)/.test(code)) {
      problems.push(rel + ': библиотечный атрибут windowSplashScreen*/postSplashScreenTheme без префикса android');
    }
    if (/@drawable\/splash\b/.test(code)) {
      problems.push(rel + ': ссылка на @drawable/splash (белая заглушка Capacitor)');
    }
    if (!/AppTheme\.NoActionBarLaunch/.test(code)) {
      problems.push(rel + ': не определён стиль AppTheme.NoActionBarLaunch');
    }
  }
  /* Базовая тема обязана опираться на AppCompat: он есть у модуля app всегда. */
  try {
    const base = fs.readFileSync(path.join(res, 'values/styles.xml'), 'utf8')
      .replace(/<!--[\s\S]*?-->/g, '');
    if (!/parent\s*=\s*"Theme\.AppCompat\./.test(base)) {
      problems.push('values/styles.xml: базовая тема не наследует Theme.AppCompat.*');
    }
  } catch (_) { /* уже отмечено выше */ }
  return problems;
}

/* ---------- 1. Валидация исходников ---------- */
if (!fs.existsSync(src)) {
  console.warn('[native] нет папки native-res — нечего копировать');
} else {
  const bad = badXmlComments(src);
  if (bad.length) {
    console.error('[native] FAIL: «--» внутри XML-комментария (запрещено спецификацией XML):');
    bad.forEach(f => console.error('[native]   ' + f));
    process.exit(1);
  }

  const stale = obsoleteInSource();
  if (stale.length) {
    console.warn('[native] устаревшие файлы сплэша в источнике — НЕ копируются:');
    stale.forEach(f => console.warn('[native]   ⤫ ' + f));
    console.warn('[native] Можно удалить из репозитория: git rm ' + stale.join(' '));
  }

  if (!fs.existsSync(androidDir)) {
    console.warn('[native] android/ ещё не создан. Выполните: npx cap add android, затем npm run native');
  } else {
    try {
      fs.mkdirSync(resDir, { recursive: true });

      /* ---------- 2. Чистка приёмника ---------- */
      const removed = purgeLegacySplash(resDir);
      if (removed.length) removed.forEach(f => console.log('[native] − убрана стартовая картинка:', f));
      else console.log('[native] чужих стартовых картинок не найдено (уже чисто)');

      /* ---------- 3. Копирование (устаревшее исключается) ---------- */
      fs.cpSync(src, resDir, { recursive: true, filter: (source) => !isObsolete(source) });

      const files = [];
      (function walk(dir, prefix) {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const rel = prefix ? prefix + '/' + e.name : e.name;
          const abs = path.join(dir, e.name);
          if (e.isDirectory()) { walk(abs, rel); continue; }
          if (isObsolete(abs)) continue;
          files.push(rel);
        }
      })(src, '');
      files.forEach(f => console.log('[native] ✓ res/' + f));

      /* ---------- 4. Проверка стартового окна ---------- */
      const missing = REQUIRED.filter(rel => !fs.existsSync(path.join(resDir, rel)));
      if (missing.length) {
        console.error('[native] FAIL: не хватает ресурсов ровного стартового окна:');
        missing.forEach(m => console.error('[native]   ' + m));
        process.exit(1);
      }
      const left = legacySplashLeft(resDir);
      if (left.length) {
        console.error('[native] FAIL: стартовая картинка осталась в приёмнике:');
        left.forEach(f => console.error('[native]   ' + f));
        process.exit(1);
      }
      const problems = validateLaunchThemes(resDir);
      if (problems.length) {
        console.error('[native] FAIL: темы запуска требуют библиотеку splashscreen или битые ссылки:');
        problems.forEach(p => console.error('[native]   ' + p));
        console.error('[native] Разрешены только Theme.AppCompat.* и android:windowSplashScreen* в values-v31.');
        process.exit(1);
      }
      console.log('[native] ✓ темы запуска: AppCompat + платформенные атрибуты v31, без core-splashscreen');
      console.log('[native] ✓ стартовое окно: ровное поле onyx_bg без знака — бренд-экран один (наш сплэш)');
    } catch (e) {
      console.error('[native] копирование ресурсов не удалось:', e && e.message);
      process.exit(1);
    }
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
  try {
    const xml = fs.readFileSync(m, 'utf8');
    if (/foregroundServiceType\s*=\s*"[^"]*mediaPlayback/.test(xml)) declared = true;
  } catch (e) { console.warn('[native] манифест не прочитан:', m, e && e.message); }
}
if (!checked) console.warn('[native] манифесты не найдены — проверка foregroundServiceType пропущена');
else if (declared) console.log('[native] ✓ foregroundServiceType="mediaPlayback" объявлен');
else console.warn(
  '[native] ВНИМАНИЕ: foregroundServiceType="mediaPlayback" не найден.\n' +
  'На Android 14+ запуск сервиса упадёт. Проверьте\n' +
  'plugins/onyx-player/android/src/main/AndroidManifest.xml.'
);