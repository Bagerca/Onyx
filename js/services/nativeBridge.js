/* ============================================================
ONYX · Нативный мост. Гарантирует наличие JS-обёрток плагинов
в window.Capacitor.Plugins без бандлера (через import map).
В браузере no-op. Каждый плагин опционален — ядро не ломается.
Локальные Kotlin-плагины (OnyxPlayer, ScopedStorage) не имеют
npm-модуля: регистрируются через registerPlugin из core.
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
  for (const name of LOCAL_PLUGINS) await registerLocal(name);
}

export default { initNativeBridge };