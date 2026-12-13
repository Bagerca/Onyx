/* ============================================================
ONYX · Нативный мост. Гарантирует наличие JS-обёрток плагинов
в window.Capacitor.Plugins без бандлера (через import map).
В браузере no-op. Каждый плагин опционален — ядро не ломается.
Локальные Kotlin-плагины (OnyxPlayer, ScopedStorage) не имеют
npm-модуля: регистрируются через registerPlugin из core.

ВАЖНО: registerPlugin создаёт JS-прокси даже если нативного
плагина нет в APK. Поэтому реальное наличие проверяем по
window.Capacitor.PluginHeaders (его заполняет нативный мост).
Возвращаем диагностику, чтобы app.js показал громкое
предупреждение вместо тихой деградации.
============================================================ */
import { isNative } from '../utils/helpers.js';

const SPECS = [
  ['Filesystem', '@capacitor/filesystem', 'Filesystem'],
  ['Share', '@capacitor/share', 'Share'],
  ['FilePicker', '@capawesome/capacitor-file-picker', 'FilePicker']
];
const LOCAL_PLUGINS = ['OnyxPlayer', 'ScopedStorage'];

async function registerLocal(name) {
  if (window.Capacitor.Plugins[name]) {
    console.log('[NativeBridge] ✓', name, '(native bridge)');
    return;
  }
  try {
    const { registerPlugin } = await import('@capacitor/core');
    window.Capacitor.Plugins[name] = registerPlugin(name);
    console.log('[NativeBridge] ✓', name, '(registerPlugin)');
  } catch (e) {
    console.warn('[NativeBridge]', name, 'недоступен:', e && e.message);
  }
}

/* Реально ли нативный плагин присутствует в APK (по PluginHeaders). */
function nativePresent(name) {
  const headers = (window.Capacitor && window.Capacitor.PluginHeaders) || [];
  return headers.some(h => h && h.name === name);
}

export async function initNativeBridge() {
  const diag = { presentLocal: [], missingLocal: [] };
  if (!isNative()) { console.log('[NativeBridge] web-режим, пропуск'); return diag; }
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

  for (const name of LOCAL_PLUGINS) await registerLocal(name);

  for (const name of LOCAL_PLUGINS) {
    if (nativePresent(name)) diag.presentLocal.push(name);
    else diag.missingLocal.push(name);
  }
  if (diag.missingLocal.length) {
    console.error('[NativeBridge] НАТИВНЫЕ МОДУЛИ ОТСУТСТВУЮТ В APK:', diag.missingLocal.join(', '));
  } else {
    console.log('[NativeBridge] все локальные плагины на месте:', diag.presentLocal.join(', '));
  }
  return diag;
}

export default { initNativeBridge };