/* ============================================================
ONYX · Сборка web-ассетов в www/ (webDir для Capacitor).
Копирует только нужное, без node_modules/android/scripts.
Запуск: npm run build:web
ИЗМЕНЕНО (партия U3): build-stamp переехал сюда из legacy
scripts/sync-web.mjs (тот не был подключён к package.json,
поэтому js/utils/build.js протухал: штамп оставался от последнего
ручного запуска sync-web, а npm run build:web копировал его как есть).
Теперь штамп пишет АКТУАЛЬНЫЙ скрипт пайплайна — и пишет его
СТРОГО ДО копирования, иначе www/ получил бы предыдущую версию.
Формат штампа прежний, ДОСЛОВНО: BUILD='web-<base36 времени>',
BUILD_AT='YYYY-MM-DD HH:MM:SS' (UTC, как в sync-web), лог '[Boot]'
одноразовый через window.__onyxBuildLogged. Контракт модуля
build.js (named + default) не менялся — потребители
(audioService, app) не правятся.
Отказ записи штампа НЕ валит сборку: warn в лог, копирование
продолжается (диагностика не должна ломать релиз).
============================================================ */
import fs from 'fs';
import path from 'path';

const root = process.cwd();
const out = path.join(root, 'www');
const items = ['index.html', 'css', 'js', 'assets'];

/* --- Build-stamp: пишем ДО копирования js/ в www/ --- */
function stampBuild() {
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const buildId = 'web-' + Date.now().toString(36);
  const buildFile = path.join(root, 'js', 'utils', 'build.js');
  const src = `// js/utils/build.js
/* Сгенерировано scripts/build-web.mjs — не редактировать вручную. */
export const BUILD = '${buildId}';
export const BUILD_AT = '${stamp}';
if (!window.__onyxBuildLogged) {
window.__onyxBuildLogged = true;
console.log('[Boot] ONYX build=' + BUILD + ' at=' + BUILD_AT);
}
export default { BUILD, BUILD_AT };
`;
  try {
    fs.mkdirSync(path.dirname(buildFile), { recursive: true });
    fs.writeFileSync(buildFile, src);
    console.log(`[build-web] build-stamp: ${buildId} @ ${stamp}`);
  } catch (e) {
    console.warn('[build-web] build-stamp не записан:', e && e.message);
  }
}

stampBuild();

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

for (const item of items) {
  const src = path.join(root, item);
  if (!fs.existsSync(src)) { console.warn('[build-web] пропущено:', item); continue; }
  fs.cpSync(src, path.join(out, item), { recursive: true });
  console.log('[build-web] ✓', item);
}

console.log('[build-web] www готово → npx cap copy android');