/* ============================================================
ONYX · Подготовка Android-проекта в CI.
Папка android/ в .gitignore и генерируется заново на каждом
билде, поэтому разрешения добавляются скриптом, а не руками.
Идемпотентно: уже объявленные permissions не дублируются.
Запуск: node scripts/ci-prepare-android.mjs
============================================================ */
import fs from 'node:fs';
const MANIFEST = 'android/app/src/main/AndroidManifest.xml';
const PERMS = [
['android.permission.INTERNET', ''],
['android.permission.READ_MEDIA_AUDIO', ''],
['android.permission.READ_EXTERNAL_STORAGE', ' android:maxSdkVersion="32"'],
['android.permission.FOREGROUND_SERVICE', ''],
['android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK', ''],
['android.permission.POST_NOTIFICATIONS', ''],
['android.permission.WAKE_LOCK', '']
];
if (!fs.existsSync(MANIFEST)) {
console.error('[ci-android] манифест не найден — сначала выполните npx cap add android');
process.exit(1);
}
let xml = fs.readFileSync(MANIFEST, 'utf8');
const missing = PERMS.filter(([name]) => !xml.includes(`"${name}"`));
if (!missing.length) {
console.log('[ci-android] все разрешения уже на месте');
} else {
const block = missing.map(([name, extra]) => `    <uses-permission android:name="${name}"${extra} />`).join('\n');
if (!/<application/.test(xml)) { console.error('[ci-android] тег <application> не найден'); process.exit(1); }
xml = xml.replace('<application', block + '\n    <application');
fs.writeFileSync(MANIFEST, xml);
missing.forEach(([name]) => console.log('[ci-android] + ' + name));
}
console.log('[ci-android] манифест готов'); 