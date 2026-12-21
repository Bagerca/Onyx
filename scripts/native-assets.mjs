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
     итерации, когда системное окно рисовало знак и ауру. Именно
     они давали второй бренд-экран перед нашим сплэшем;
3) копирование native-res → res;
4) проверка, что тёмное стартовое окно на месте: цвета, обе темы,
   прозрачная иконка, и что styles.xml больше не ссылается на
   @drawable/splash.

ИЗМЕНЕНО (ФИКС ПАДЕНИЯ CI «стартовая картинка вернулась после
копирования: drawable/onyx_splash.xml, drawable/onyx_splash_aura.xml»).
Причина: чистка на шаге 2 трогала только ПРИЁМНИК (android/res),
а два устаревших файла остались в ИСТОЧНИКЕ native-res/drawable —
они были закоммичены прежней итерацией сплэша. Копирование
возвращало их на место, и пост-проверка валила сборку.
Теперь устаревшие файлы ИСКЛЮЧАЮТСЯ ИЗ КОПИРОВАНИЯ (filter у
cpSync) и из валидации комментариев: приёмник остаётся чистым,
а источник правды скрипт НЕ мутирует (никаких скрытых удалений
закоммиченных файлов). Файлы в native-res становятся инертными;
их можно удалить из репозитория вручную — скрипт этого не требует.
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
   окне). Пути относительно native-res, в нижнем регистре.
   Они НЕ копируются и НЕ валидируются; в приёмнике удаляются. */
const OBSOLETE = new Set([
  'drawable/onyx_splash.xml',
  'drawable/onyx_splash_aura.xml',
  'drawable/onyx_splash_icon.xml',
  'drawable/onyx_splash_mark.xml',
  'drawable/onyx_splash_brand.xml',
]);

/* Белая заглушка Capacitor. */
const CAPACITOR_SPLASH = /^splash(\.9)?\.(png|jpg|jpeg|webp|xml)$/i;
/* Наша прежняя итерация со знаком/аурой; blank — актуальная, её не трогаем. */
const LEGACY_ONYX_SPLASH = /^onyx_splash(?!_blank\.xml$).*\.xml$/i;

/** Путь относительно native-res, с прямыми слэшами, в нижнем регистре. */
function relOf(p) {
  return path.relative(src, p).split(path.sep).join('/').toLowerCase();
}
function isObsolete(p) {
  return OBSOLETE.has(relOf(p));
}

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
      if (isObsolete(p)) continue;   // устаревшее не копируется — не валидируем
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

/** Каталог drawable* → список файлов (пустой при отказе чтения). */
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

/** Убирает чужие и устаревшие стартовые картинки из приёмника. */
function purgeLegacySplash(res) {
  const removed = [];
  for (const { dir, files } of drawableDirs(res)) {
    for (const f of files) {
      if (!CAPACITOR_SPLASH.test(f) && !LEGACY_ONYX_SPLASH.test(f)) continue;
      const p = path.join(dir, f);
      try {
        fs.rmSync(p, { force: true });
        removed.push(path.relative(root, p));
      } catch (e) {
        console.warn('[native] не удалось убрать стартовую картинку:', p, e && e.message);
      }
    }
  }
  return removed;
}

/** Остатки после копии (не должно быть ни одного). */
function legacySplashLeft(res) {
  const left = [];
  for (const { name, files } of drawableDirs(res)) {
    for (const f of files) {
      if (CAPACITOR_SPLASH.test(f) || LEGACY_ONYX_SPLASH.test(f)) left.push(name + '/' + f);
    }
  }
  return left;
}

/** Устаревшие файлы, лежащие в источнике (для подсказки, не для ошибки). */
function obsoleteInSource() {
  const out = [];
  for (const rel of OBSOLETE) {
    const p = path.join(src, rel);
    if (fs.existsSync(p)) out.push('native-res/' + rel);
  }
  return out.sort();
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

  const stale = obsoleteInSource();
  if (stale.length) {
    console.warn('[native] устаревшие файлы сплэша в источнике — НЕ копируются:');
    stale.forEach(f => console.warn('[native]   ⤫ ' + f));
    console.warn('[native] Их можно удалить из репозитория: git rm ' + stale.join(' '));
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
      fs.cpSync(src, resDir, {
        recursive: true,
        filter: (source) => !isObsolete(source),
      });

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
        console.error('[native] Проверьте, что native-res/values и native-res/values-v31 закоммичены.');
        process.exit(1);
      }
      const left = legacySplashLeft(resDir);
      if (left.length) {
        console.error('[native] FAIL: стартовая картинка осталась в приёмнике:');
        left.forEach(f => console.error('[native]   ' + f));
        console.error('[native] Удалите эти файлы из native-res/drawable и повторите npm run native.');
        process.exit(1);
      }
      for (const rel of ['values/styles.xml', 'values-v31/styles.xml']) {
        const p = path.join(resDir, rel);
        const xml = fs.readFileSync(p, 'utf8');
        if (/@drawable\/splash\b/.test(xml)) {
          console.error('[native] FAIL: ' + rel + ' всё ещё ссылается на @drawable/splash (белая заглушка).');
          process.exit(1);
        }
        if (!/onyx_splash_blank/.test(xml)) {
          console.error('[native] FAIL: ' + rel + ' не задаёт прозрачную иконку onyx_splash_blank.');
          process.exit(1);
        }
      }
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
  'plugins/onyx-player/android/src/main/AndroidManifest.xml:\n' +
  '  <service android:name="com.onyx.player.PlaybackService"\n' +
  '           android:foregroundServiceType="mediaPlayback" android:exported="true" />\n' +
  'Точное имя сервиса смотрите в merged-манифесте после сборки.'
);