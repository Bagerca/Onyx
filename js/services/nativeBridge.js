/* ============================================================
ONYX · Нативный мост. Гарантирует наличие JS-обёрток плагинов
в window.Capacitor.Plugins без бандлера (через import map).
В браузере no-op. Каждый плагин опционален — ядро не ломается.
ScopedStorage убран: пакета нет в npm. Выбор файлов — FilePicker,
чтение байтов — через content-прокси Capacitor (см. fileService).
============================================================ */
import { isNative } from '../utils/helpers.js';
const SPECS = [
['Filesystem', '@capacitor/filesystem', 'Filesystem'],
['Share', '@capacitor/share', 'Share'],
['FilePicker', '@capawesome/capacitor-file-picker', 'FilePicker'],
['NativeAudio', '@capgo/native-audio', 'NativeAudio'],
['MediaSession', '@capgo/capacitor-media-session', 'MediaSession']
];
export async function initNativeBridge() {
if (!isNative()) { console.log('[NativeBridge] web-режим, пропуск'); return; }
window.Capacitor.Plugins = window.Capacitor.Plugins || {};
for (const [name, spec, exportName] of SPECS) {
if (window.Capacitor.Plugins[name]) continue;
try {
const mod = await import(spec);
const plugin = mod[exportName] || Object.values(mod).find(v => v && typeof v === 'object');
if (plugin) { window.Capacitor.Plugins[name] = plugin; console.log('[NativeBridge] ✓', name); }
} catch (e) {
console.warn('[NativeBridge] плагин недоступен:', name, e && e.message);
}
}
}
export default { initNativeBridge };