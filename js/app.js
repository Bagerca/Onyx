/* ============================================================
ONYX · Точка входа — только сборка и запуск.
УНИФИКАЦИЯ: оболочка мини-плеера — components/miniPlayer.js;
scanline считает состояние через progressBar.scanProgress и пишет
значение через createProgressBar; notFound — emptyState.
Маршрут /artists/:key — профиль исполнителя; системная кнопка Back
— services/backButtonService; дозагрузка тегов у треков без tagsOk.
ИЗМЕНЕНО: SCANLINE ПОКАЗЫВАЕТ ОБХОД ПАПКИ.
Прежде полоса на верхней кромке жила только на фазах с известным
total. На телефоне обход SAF (сотни IPC-вызовов) шёл молча: total
ещё не известен, ratio=0, полоса невидима. Теперь scanProgress
отдаёт фазу 'walking' с признаком indeterminate, и scanline
переходит в режим бегущего сегмента — работа видна с первого кадра
после закрытия системного пикера. Селектор подписки дополнен
scan.found, иначе счётчик не двигался бы между публикациями.
ИЗМЕНЕНО: ОДИН ЭКРАН ЗАГРУЗКИ. Системный стартовый экран APK —
плоское поле цвета bg без знака (native-res), поэтому бренд-экран
ровно один — наш сплэш. Режим сплэша подтверждается по isNative()
до первой покраски контента; снятие — через два кадра rAF, чтобы
фейд не начинался раньше, чем отрисован список.
ИЗМЕНЕНО (ФИКС «вечный сплэш на втором запуске, папка на SD-карте»).
Сплэш снимался ТОЛЬКО в конце boot(): catch ловит отказы, но не
ЗАВИСАНИЯ — любой await, который никогда не завершится, держал
бренд-экран вечно. На втором запуске в IndexedDB уже есть
source/safTree, и collectionService.init ждал mergeService.load →
SAF-чтение сайдкара с SD-карты: DocumentsProvider может молчать
бесконечно. Первый запуск работал, потому что источника ещё не было
и SAF пропускался; сброс данных «лечил» тем же способом. Теперь:
· WATCHDOG: через SPLASH_WATCHDOG_MS сплэш снимается принудительно,
  что бы ни зависло; штатное снятие отменяет таймер;
· ФАЗОВЫЕ ЛОГИ '[Onyx] boot · …': по logcat видно, на каком шаге
  встало; watchdog печатает последнюю достигнутую фазу;
· сам SAF-сайдкар убран с критического пути boot
  (collections/crud.js — фоновая загрузка групп) и ограничен
  таймаутом (file/sidecar.js), IndexedDB получил onblocked/onabort.
============================================================ */
import store from './store.js';
import router from './router.js';
import db from './utils/db.js';
import perf from './utils/perf.js';
import { APP_VERSION } from './config.js';
import { applyTheme, applyDensity } from './themes.js';
import { setLocale, t } from './utils/strings.js';
import { $, $$, esc, isNative } from './utils/helpers.js';
import { icon } from './utils/icons.js';
import { toast } from './components/modal.js';
import { renderEmpty } from './components/emptyState.js';
import { createProgressBar, scanProgress } from './components/progressBar.js';
import { miniPlayerHtml, createMiniPlayer } from './components/miniPlayer.js';
import player from './components/player.js';
import spectrum from './components/spectrum.js';
import fileService from './services/fileService.js';
import tagService from './services/tagService.js';
import collectionService from './services/collectionService.js';
import mediaSession from './services/mediaSessionService.js';
import equalizerService from './services/equalizerService.js';
import { initNativeBridge } from './services/nativeBridge.js';
import { initBackButton } from './services/backButtonService.js';
import * as libraryView from './views/libraryView.js';
import * as collectionsView from './views/collectionsView.js';
import * as playerView from './views/playerView.js';
import * as settingsView from './views/settingsView.js';
import * as editorView from './views/editorView.js';
import * as trimmerView from './views/trimmerView.js';
import * as healthView from './views/healthView.js';
import * as equalizerView from './views/equalizerView.js';

const NAV = [
  ['library', '/library', 'music'],
  ['collections', '/collections', 'grid'],
  ['settings', '/settings', 'settings']
];

/* Watchdog сплэша: boot не имеет права держать бренд-экран вечно.
   7 с — с запасом на большой индекс и медленный IndexedDB. */
const SPLASH_WATCHDOG_MS = 7000;

/* Длительность фейда сплэша = --motion-slow активного тира. */
function splashFadeMs() {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--motion-slow').trim();
    const n = parseFloat(raw);
    if (Number.isFinite(n) && n > 0) return raw.endsWith('ms') ? n : n * 1000;
  } catch (_) { /* noop */ }
  return 420;
}

let splashDismissed = false;
let splashWatchdog = 0;
let bootPhase = 'старт';

function dismissSplash() {
  if (splashWatchdog) { clearTimeout(splashWatchdog); splashWatchdog = 0; }
  if (splashDismissed) return;
  splashDismissed = true;
  const splash = $('#splash');
  if (!splash) return;
  const ms = splashFadeMs();
  splash.classList.add('is-done');
  setTimeout(() => { try { splash.remove(); } catch (_) { /* noop */ } }, ms + 80);
  console.log('[Onyx] сплэш снят за', Math.round(ms), 'мс');
}

function buildShell() {
  const app = $('#app');
  const shell = document.createElement('div');
  shell.className = 'shell';
  shell.innerHTML = `
    <i class="scanline hidden" data-scanline aria-hidden="true"></i>
    <main class="outlet" id="outlet"></main>
    ${miniPlayerHtml()}
    <nav class="bottom-nav" aria-label="${esc(t('app.name'))}">
      ${NAV.map(([k, path, ic]) => {
        const label = esc(t('nav.' + k));
        return `<button type="button" class="nav-item" data-nav="${path}" aria-label="${label}" title="${label}">${icon(ic)}</button>`;
      }).join('')}
    </nav>`;
  app.appendChild(shell);
  return shell;
}

function syncNav(path) {
  let base = path;
  if (path === '/player' || path === '/equalizer' || path.startsWith('/track') || path.startsWith('/editor') || path.startsWith('/trim')) base = null;
  else if (path.startsWith('/collections') || path.startsWith('/artists')) base = '/collections';
  else if (path.startsWith('/health')) base = '/settings';
  $$('.nav-item').forEach(b => {
    const on = base !== null && b.dataset.nav === base;
    b.classList.toggle('is-active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
}

function wireNav(shell) {
  const nav = $('.bottom-nav', shell);
  if (!nav) return;
  const swallow = e => { e.preventDefault(); };
  nav.addEventListener('contextmenu', swallow);
  nav.addEventListener('selectstart', swallow);
  nav.addEventListener('dragstart', swallow);
  $$('.nav-item', nav).forEach(b => {
    b.addEventListener('contextmenu', swallow);
    b.addEventListener('click', () => {
      const path = b.dataset.nav;
      if (path) router.navigate(path);
    });
  });
}

function wireScanline(shell) {
  const line = $('[data-scanline]', shell);
  const bar = createProgressBar(line);
  let lastActive = null;
  const paint = () => {
    const sp = scanProgress(store.get().library.scan);
    if (sp.active !== lastActive) { line.classList.toggle('hidden', !sp.active); lastActive = sp.active; }
    /* Обход папки: объём неизвестен — бегущий сегмент вместо доли. */
    bar.setIndeterminate(sp.indeterminate);
    bar.set(sp.ratio);
  };
  store.subscribe(['library'], paint,
    s => [s.library.scan.status, s.library.scan.done, s.library.scan.total, s.library.scan.found]);
  paint();
}

function notFoundView(outlet) {
  const el = document.createElement('section');
  el.className = 'view';
  const box = document.createElement('div');
  el.appendChild(box);
  renderEmpty(box, {
    icon: 'alert',
    title: t('error.notFound'),
    text: t('error.notFoundText'),
    actions: [{ label: t('error.home'), kind: 'primary', onClick: () => router.navigate('/library') }],
  });
  outlet.appendChild(el);
  return () => {};
}

/* Дозагрузка тегов у треков, чьё чтение было прервано/отменено. */
function healUntagged() {
  fileService.ready().then(() => {
    const untagged = store.get().library.tracks.filter(tr => !tr.tagsOk);
    if (!untagged.length) return;
    console.log('[Onyx] дозагрузка тегов у непрочитанных треков:', untagged.length);
    tagService.startQueue(untagged);
  }).catch(e => console.warn('[Onyx] tag auto-heal', e && e.message));
}

async function boot() {
  const t0 = performance.now();
  /* Фазовый лог: последняя напечатанная фаза = место зависания. */
  const phase = name => {
    bootPhase = name;
    console.log('[Onyx] boot · ' + name + ' (+' + Math.round(performance.now() - t0) + ' мс)');
  };
  console.log(`[Onyx] boot v${APP_VERSION}, native=${isNative()}`);
  try {
    /* Гарантия снятия сплэша: даже если какой-то await ниже никогда
       не завершится (зависший SAF-провайдер SD-карты, заблокированный
       IndexedDB), бренд-экран уйдёт, а приложение дорисуется позже. */
    splashWatchdog = setTimeout(() => {
      splashWatchdog = 0;
      console.warn('[Onyx] boot не завершён за ' + SPLASH_WATCHDOG_MS +
        ' мс (последняя фаза: ' + bootPhase + ') — снимаю сплэш принудительно');
      dismissSplash();
    }, SPLASH_WATCHDOG_MS);

    perf.init();
    document.documentElement.dataset.splash = isNative() ? 'native' : 'web';
    const s = store.get().settings;
    applyTheme(s.theme, s.mode); applyDensity(s.density); setLocale(s.language);

    phase('IndexedDB: открытие');
    await db.init();

    try {
      const src = await db.kv.get('source');
      if (src && src.kind === 'demo') {
        await db.tracks.clear(); await db.demo.clear(); await db.kv.set('source', null);
        console.log('[Onyx] legacy demo-библиотека удалена');
      }
    } catch (e) { console.warn('[Onyx] demo cleanup', e); }

    phase('мост Capacitor');
    const nativeDiag = await initNativeBridge();
    if (isNative() && nativeDiag && nativeDiag.missingLocal && nativeDiag.missingLocal.length) {
      console.error('[Onyx] Нативные модули не найдены в APK:', nativeDiag.missingLocal.join(', '));
      toast('Нативные модули не загружены (' + nativeDiag.missingLocal.join(', ') + '). Переустановите APK из последнего релиза.', 'warning', 15000);
    }
    if (isNative()) {
      mediaSession.ensurePermission()
        .then(ok => console.log('[Onyx] уведомления:', ok ? 'разрешены' : 'не выданы'))
        .catch(e => console.warn('[Onyx] notifications permission', e));
    }

    phase('индекс треков');
    const tracks = await db.tracks.getAll();
    const source = (await db.kv.get('source')) || null;
    store.setTracks(tracks, source);

    phase('коллекции');
    await collectionService.init();

    const shell = buildShell();
    wireScanline(shell);
    createMiniPlayer(shell);
    wireNav(shell);
    window.addEventListener('onyx:route', e => syncNav(e.detail.path));

    phase('файловый сервис');
    await fileService.init();
    fileService.restoreWeb();
    healUntagged();
    player.init();
    spectrum.init();
    equalizerService.init().catch(e => console.warn('[Onyx] equalizer init', e));

    router.register('/library', libraryView.mount, t('library.title'));
    router.register('/collections', collectionsView.mount, t('collections.title'));
    router.register('/collections/:id', collectionsView.mount, t('collections.title'));
    router.register('/artists/:key', collectionsView.mountArtist, t('collections.title'));
    router.register('/player', playerView.mount, t('player.nowPlaying'));
    router.register('/track/:id', playerView.mount, t('player.nowPlaying'));
    router.register('/editor', editorView.mount, t('editor.title'));
    router.register('/editor/:id', editorView.mount, t('editor.title'));
    router.register('/trim', trimmerView.mount, t('trimmer.title'));
    router.register('/trim/:id', trimmerView.mount, t('trimmer.title'));
    router.register('/health', healthView.mount, t('health.title'));
    router.register('/equalizer', equalizerView.mount, t('eq.title'));
    router.register('/settings', settingsView.mount, t('settings.title'));
    router.setNotFound(notFoundView);
    if (!location.hash || location.hash === '#' || location.hash === '#/') history.replaceState(null, '', '#/library');

    phase('роутер');
    router.start($('#outlet', shell));
    syncNav(router.current());
    initBackButton().catch(e => console.warn('[Onyx] backButton init', e));

    let lastLang = s.language, lastTheme = s.theme, lastMode = s.mode, lastDensity = s.density;
    store.subscribe(['settings'], () => {
      const st = store.get().settings;
      if (st.theme !== lastTheme || st.mode !== lastMode) { lastTheme = st.theme; lastMode = st.mode; applyTheme(st.theme, st.mode); }
      if (st.density !== lastDensity) { lastDensity = st.density; applyDensity(st.density); }
      if (st.language !== lastLang) { lastLang = st.language; if (setLocale(st.language)) router.reload(); }
    });

    let lastErrToast = 0;
    const report = msg => {
      console.error('[Onyx]', msg);
      const now = Date.now();
      if (now - lastErrToast > 5000) { lastErrToast = now; toast(String(msg).slice(0, 120), 'error'); }
    };
    window.addEventListener('error', e => report(e.message));
    window.addEventListener('unhandledrejection', e => report(e.reason && e.reason.message || e.reason));
    window.addEventListener('offline', () => toast(t('toast.offline'), 'warning'));

    requestAnimationFrame(() => requestAnimationFrame(dismissSplash));
    window.__ONYX__ = { store, db, player, router, perf, version: APP_VERSION };
    phase('готово · ' + tracks.length + ' треков');
  } catch (e) {
    console.error('[Onyx] фатальная ошибка boot (фаза: ' + bootPhase + ')', e);
    if (splashWatchdog) { clearTimeout(splashWatchdog); splashWatchdog = 0; }
    splashDismissed = true;
    const app = $('#app');
    app.innerHTML = '';
    renderEmpty(app, {
      icon: 'alert', tone: 'danger',
      title: 'Onyx не смог запуститься',
      text: String(e && e.message || e),
    });
  }
}

boot();