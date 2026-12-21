// js/utils/clipboard.js
/* ============================================================
ONYX · Единый clipboard с fallback для WebView.
Выделено из utils/helpers.js (партия A) ДОСЛОВНО.
Потребители (через фасад helpers): chipInput (тап по чипу),
iconInspector (имя файла иконки), artist/avatar (ожидаемое имя
файла аватара).
Путь: async Clipboard API (secure context) → execCommand('copy')
через скрытый textarea — Android WebView без secure context
получает рабочий fallback. Логи '[Clipboard]' сохранены.
ПОВЕДЕНИЕ 1:1. Модуль ничего не импортирует.
============================================================ */

/** Clipboard: async API → execCommand fallback (WebView без secure context). */
export async function copyText(text) {
  const s = String(text ?? '');
  if (!s) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(s); return true; }
  } catch (e) { console.warn('[Clipboard] API отказал, пробую fallback:', e && e.message); }
  try {
    const ta = document.createElement('textarea');
    ta.value = s;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, s.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return !!ok;
  } catch (e) {
    console.warn('[Clipboard] fallback отказал:', e && e.message);
    return false;
  }
}

export default { copyText };