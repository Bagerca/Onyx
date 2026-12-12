/* ============================================================
   ONYX · Сборка web-ассетов в www/ (webDir для Capacitor).
   Копирует только нужное, без node_modules/android/scripts.
   Запуск: npm run build:web
   ============================================================ */
import fs from 'fs';
import path from 'path';

const root = process.cwd();
const out = path.join(root, 'www');
const items = ['index.html', 'css', 'js', 'assets'];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

for (const item of items) {
  const src = path.join(root, item);
  if (!fs.existsSync(src)) { console.warn('[build-web] пропущено:', item); continue; }
  fs.cpSync(src, path.join(out, item), { recursive: true });
  console.log('[build-web] ✓', item);
}
console.log('[build-web] www готово → npx cap copy android');