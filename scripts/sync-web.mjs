// scripts/sync-web.mjs
/* ============================================================
   ONYX · Единый источник правды. Корень (index.html, css/, js/,
   assets/) → webDir из capacitor.config.json. СТАРЫЕ js/css в
   webDir удаляются полностью — расходящихся копий больше нет.
   Запуск: node scripts/sync-web.mjs && npx cap copy android
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const cfgPath = path.join(root, 'capacitor.config.json');
let webDir = 'www';
try {
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  if (cfg.webDir) webDir = cfg.webDir;
  console.log(`[Sync] webDir из capacitor.config.json: ${webDir}`);
} catch (e) {
  console.warn('[Sync] capacitor.config.json не прочитан, использую www:', e.message);
}

if (path.resolve(webDir) === root) {
  console.log('[Sync] webDir = корень проекта. Копирование не нужно — только stamp.');
}

// 1. Build-stamp
const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
const buildId = 'web-' + Date.now().toString(36);
const buildFile = path.join(root, 'js', 'utils', 'build.js');
const buildSrc = `// js/utils/build.js
/* Сгенерировано scripts/sync-web.mjs — не редактировать вручную. */
export const BUILD = '${buildId}';
export const BUILD_AT = '${stamp}';
if (!window.__onyxBuildLogged) {
  window.__onyxBuildLogged = true;
  console.log('[Boot] ONYX build=' + BUILD + ' at=' + BUILD_AT);
}
export default { BUILD, BUILD_AT };
`;
fs.mkdirSync(path.dirname(buildFile), { recursive: true });
fs.writeFileSync(buildFile, buildSrc);
console.log(`[Sync] build-stamp: ${buildId} @ ${stamp}`);

if (path.resolve(webDir) !== root) {
  const target = path.join(root, webDir);
  fs.mkdirSync(target, { recursive: true });
  // 2. Сносим старые копии начисто (главная причина «фикс не доехал до APK»)
  for (const dir of ['js', 'css']) {
    const dst = path.join(target, dir);
    if (fs.existsSync(dst)) { fs.rmSync(dst, { recursive: true, force: true }); console.log(`[Sync] удалён старый ${webDir}/${dir}`); }
  }
  // 3. Копируем актуальное
  const items = ['index.html', 'js', 'css', 'assets'];
  for (const item of items) {
    const src = path.join(root, item);
    if (!fs.existsSync(src)) { console.warn(`[Sync] пропуск (нет в корне): ${item}`); continue; }
    const dst = path.join(target, item);
    fs.cpSync(src, dst, { recursive: true });
    console.log(`[Sync] ${item} → ${webDir}/${item}`);
  }
}
console.log('[Sync] Готово. Далее: npx cap copy android && npx cap open android');