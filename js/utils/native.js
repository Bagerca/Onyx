// js/utils/native.js
/* ============================================================
ONYX · Определение среды Capacitor и доступ к нативным плагинам.
Выделено из utils/helpers.js (партия A) ДОСЛОВНО.
capPlugin возвращает прокси из window.Capacitor.Plugins или null;
реальное наличие нативного модуля проверяет nativeBridge по
PluginHeaders — здесь только адресация, без probing.
ПОВЕДЕНИЕ 1:1. Модуль ничего не импортирует.
============================================================ */

export const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

export const capPlugin = name => (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins[name]) || null;

export default { isNative, capPlugin };