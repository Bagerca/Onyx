// js/services/backButtonService.js
/* ============================================================
ONYX · Системная кнопка «Назад» Android (@capacitor/app).
Без этого сервиса Capacitor отдаёт кнопку ОС — на Android 13–15
(predictive back, targetSdk 35) это просто закрывает Activity,
минуя hash-историю SPA.
Порядок обработки одного нажатия:
1. верхний открытый <dialog> — семантика Esc: синтетический
   cancel (на нём висит cleanup queueSheet) + close (modal/
   sheetMenu/sortSheet чистятся по close);
2. открытые dropdown (подсказки поиска/чипы) — closeAllDropdowns();
3. router.canGoBack() → router.back() — точный индекс истории;
4. корень истории, но не /library → replace на /library
   (replace — чтобы не было «пинг-понга» между вкладками);
5. /library в корне — двойное нажатие за 2 с → App.exitApp(),
   первое — тост-подсказка. Музыка при выходе НЕ останавливается:
   foreground-сервис и уведомление живут своей жизнью.
В браузере — no-op. canGoBack из события плагина игнорируется:
WebView-история не знает про индекс нашего SPA-роутера.
============================================================ */
import router from '../router.js';
import { isNative, capPlugin } from '../utils/helpers.js';
import { closeAllDropdowns } from '../components/dropdown.js';
import { toast } from '../components/modal.js';
import { t } from '../utils/strings.js';

const EXIT_WINDOW_MS = 2000;
let inited = false;
let listenerHandle = null;
let lastExitPress = 0;

/** Верхний открытый диалог: top-layer = порядок showModal = порядок в DOM. */
function topDialog() {
  try {
    const open = Array.from(document.querySelectorAll('dialog[open]'));
    return open.length ? open[open.length - 1] : null;
  } catch (e) {
    console.warn('[BackButton] поиск диалога:', e && e.message);
    return null;
  }
}

/** Esc-семантика: cancel (cleanup queueSheet) → close (остальные шторки). */
function closeDialog(dlg) {
  try {
    const ev = new Event('cancel', { cancelable: true });
    dlg.dispatchEvent(ev);
    if (!ev.defaultPrevented && dlg.open) dlg.close();
    console.log('[BackButton] Back → закрыт диалог');
  } catch (e) {
    console.warn('[BackButton] закрытие диалога:', e && e.message);
    try { if (dlg.open) dlg.close(); } catch (_) { /* noop */ }
  }
}

function exitApp() {
  const App = capPlugin('App');
  try {
    if (App && typeof App.exitApp === 'function') {
      console.log('[BackButton] двойной Back в корне → выход (музыка не останавливается)');
      App.exitApp();
      return;
    }
  } catch (e) { console.error('[BackButton] exitApp:', e); }
  console.warn('[BackButton] App.exitApp недоступен — остаёмся в приложении');
}

function onBackButton() {
  try {
    const dlg = topDialog();
    if (dlg) { lastExitPress = 0; closeDialog(dlg); return; }

    if (closeAllDropdowns()) {
      lastExitPress = 0;
      console.log('[BackButton] Back → закрыт dropdown');
      return;
    }

    if (router.canGoBack()) {
      lastExitPress = 0;
      router.back('/library');
      return;
    }

    const path = router.current();
    if (path !== '/library') {
      lastExitPress = 0;
      console.log('[BackButton] корень истории → /library (replace)');
      router.navigate('/library', true);
      return;
    }

    const now = Date.now();
    if (now - lastExitPress < EXIT_WINDOW_MS) { exitApp(); return; }
    lastExitPress = now;
    toast(t('toast.exitHint'), 'info', EXIT_WINDOW_MS);
  } catch (e) {
    console.error('[BackButton] обработка Back:', e);
    // Fail-safe: не запираем пользователя на экране.
    try { router.navigate('/library', true); } catch (_) { /* noop */ }
  }
}

export async function initBackButton() {
  if (inited) return;
  if (!isNative()) { console.log('[BackButton] web-режим — системной кнопки нет, пропуск'); return; }
  const App = capPlugin('App');
  if (!App || typeof App.addListener !== 'function') {
    console.warn('[BackButton] плагин App недоступен — системная кнопка Back не перехвачена');
    return;
  }
  try {
    listenerHandle = await App.addListener('backButton', onBackButton);
    inited = true;
    console.log('[BackButton] системная кнопка Back подключена к роутеру');
  } catch (e) {
    console.error('[BackButton] подписка backButton:', e);
  }
}

export function destroyBackButton() {
  if (listenerHandle) { try { listenerHandle.remove(); } catch (_) { /* noop */ } listenerHandle = null; }
  inited = false;
  lastExitPress = 0;
}

// TODO: Future Enhancement — guard несохранённых изменений редактора
// (confirm при Back с dirty-состоянием), когда появится общий dirty-контракт.
export default { initBackButton, destroyBackButton };