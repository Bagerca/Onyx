/* ============================================================
ONYX · Нативные ресурсы. Папка android/ в .gitignore, поэтому
всё, что кладётся в res/, хранится в native-res/ и копируется
сюда после каждой регенерации платформы.

Заодно проверяет, что у сервиса воспроизведения объявлен
foregroundServiceType="mediaPlayback" (обязателен с Android 14).
Источник проверки — манифест нашего Kotlin-плагина OnyxPlayer.

НОВОЕ: СТАРТОВЫЙ ЭКРАН БЕЗ БЕЛОЙ ЗАГЛУШКИ CAPACITOR.
Шаблон Capacitor кладёт в res/drawable*///splash.png белую картинку
//с логотипом Capacitor и ставит её фоном AppTheme.NoActionBarLaunch.
//Именно её пользователь видит ДО нашего сплэша. Копирование наших
//ресурсов само по себе её не убирает: файл называется splash.png,
//а наш слой называется onyx_splash.xml, и старая картинка осталась
//бы в проекте (а в drawable-land/port она ещё и победила бы по
//квалификатору). Поэтому здесь три шага:
//  1) валидация XML комментариев в native-res (пара дефисов ломает aapt);
//  2) ЧИСТКА legacy splash.* во всех drawable* каталогах платформы;
//  3) копирование native-res → res и проверка, что тёмная тема запуска,
//     цвета, аура и слой фона действительно на месте.
//Скрипт идемпотентен: повторный запуск (в CI он идёт до и после
//cap sync) ничего не ломает и ничего не дублирует.

//Запуск: npm run native
//============================================================ */
import fs from 'fs';
import path from 'path';

const root = process.cwd();
const src = path.join(root, 'native-res');
const androidDir = path.join(root, 'android');
const resDir = path.join(androidDir, 'app', 'src', 'main', 'res');

/* Ресурсы, без которых тёмный запуск не работает. Проверяем после копии. */
const REQUIRED = [
  'values/colors.xml',
  'values/styles.xml',
  'values-v31/styles.xml',
  'drawable/onyx_splash.xml',
  'drawable/onyx_splash_aura.xml',
  'drawable/ic_onyx_launcher_fg.xml',
];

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

/**
 * Убирает стартовые заглушки шаблона Capacitor.
 * Ищем во ВСЕХ drawable* каталогах: в drawable-land-hdpi и drawable-port-hdpi
 * лежит своя splash.png, и по квалификатору она перебила бы наш слой.
 * @returns {string[]} относительные пути удалённых файлов
 */
function purgeLegacySplash(res) {
  const removed = [];
  let dirs;
  try { dirs = fs.readdirSync(res, { withFileTypes: true }); }
  catch (e) { console.warn('[native] res не прочитан:', res, e && e.message); return removed; }

  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    if (!/^drawable/i.test(d.name)) continue;
    const dir = path.join(res, d.name);
    let files;
    try { files = fs.readdirSync(dir); }
    catch (e) { console.warn('[native] каталог не прочитан:', dir, e && e.message); continue; }
    for (const f of files) {
      /* Только basename splash: наши onyx_splash* не трогаем. */
      if (!/^splash(\.9)?\.(png|jpg|jpeg|webp|xml)$/i.test(f)) continue;
      const p = path.join(dir, f);
      try {
        fs.rmSync(p, { force: true });
        removed.push(path.relative(root, p));
      } catch (e) {
        console.warn('[native] не удалось убрать заглушку:', p, e && e.message);
      }
    }
  }
  return removed;
}

/** Остатки заглушки после копии (не должно быть ни одного). */
function legacySplashLeft(res) {
  const left = [];
  let dirs;
  try { dirs = fs.readdirSync(res, { withFileTypes: true }); } catch (_) { return left; }
  for (const d of dirs) {
    if (!d.isDirectory() || !/^drawable/i.test(d.name)) continue;
    let files;
    try { files = fs.readdirSync(path.join(res, d.name)); } catch (_) { continue; }
    for (const f of files) {
      if (/^splash(\.9)?\.(png|jpg|jpeg|webp|xml)$/i.test(f)) left.push(d.name + '/' + f);
    }
  }
  return left;
}

/* ---------- 1. Валидация исходников ---------- */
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
    try {
      fs.mkdirSync(resDir, { recursive: true });

      /* ---------- 2. Чистка белой заглушки Capacitor ---------- */
      const removed = purgeLegacySplash(resDir);
      if (removed.length) {
        removed.forEach(f => console.log('[native] − убрана заглушка запуска:', f));
      } else {
        console.log('[native] заглушек splash.* не найдено (уже чисто)');
      }

      /* ---------- 3. Копирование наших ресурсов ---------- */
      fs.cpSync(src, resDir, { recursive: true });
      const files = [];
      (function walk(dir, prefix) {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const rel = prefix ? prefix + '/' + e.name : e.name;
          if (e.isDirectory()) walk(path.join(dir, e.name), rel); else files.push(rel);
        }
      })(src, '');
      files.forEach(f => console.log('[native] ✓ res/' + f));

      /* ---------- 4. Проверка тёмного запуска ---------- */
      const missing = REQUIRED.filter(rel => !fs.existsSync(path.join(resDir, rel)));
      if (missing.length) {
        console.error('[native] FAIL: не хватает ресурсов тёмного стартового экрана:');
        missing.forEach(m => console.error('[native]   ' + m));
        console.error('[native] Проверьте, что native-res/values и native-res/values-v31 закоммичены.');
        process.exit(1);
      }
      const left = legacySplashLeft(resDir);
      if (left.length) {
        console.error('[native] FAIL: белая заглушка запуска вернулась после копирования:');
        left.forEach(f => console.error('[native]   ' + f));
        process.exit(1);
      }
      console.log('[native] ✓ стартовый экран: фон onyx_bg, знак Onyx, заглушка Capacitor удалена');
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
  'plugins/onyx-player/android/src/main/AndroidManifest.xml:\n' +
  '  <service android:name="com.onyx.player.PlaybackService"\n' +
  '           android:foregroundServiceType="mediaPlayback" android:exported="true" />\n' +
  'Точное имя сервиса смотрите в merged-манифесте после сборки.'
);