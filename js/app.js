/* ============================================================
ONYX · Точка входа.
Нижняя навигация: только иконки, без подсветки при удержании.
Мини-плеер скрывается на задачах-экранах (плеер, редактор, триммер):
иначе он перекрывает липкую панель действий и кнопку «Сохранить».
Мини-плеер: иконки не перепарсиваются на тик позиции, прогресс —
transform: scaleX, подписки с селекторами.
============================================================ */
import store from './store.js';
import router from './router.js';
import db from './utils/db.js';
import perf from './utils/perf.js';
import { APP_VERSION } from './config.js';
import { applyTheme, applyDensity } from './themes.js';
import { setLocale, t } from './utils/strings.js';
import { $, $$, esc, isNative, clamp } from './utils/helpers.js';
import { creditsHtml, creditsText } from './utils/credits.js';
import { icon } from './utils/icons.js';
import { toast } from './components/modal.js';
import player from './components/player.js';
import spectrum from './components/spectrum.js';
import fileService from './services/fileService.js';
import tagService from './services/tagService.js';
import collectionService from './services/collectionService.js';
import mediaSession from './services/mediaSessionService.js';
import equalizerService from './services/equalizerService.js';
import { initNativeBridge } from './services/nativeBridge.js';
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

function buildShell() {
  const app = $('#app');
  const shell = document.createElement('div');
  shell.className = 'shell';
  shell.innerHTML = `
<i class="scanline hidden" data-scanline aria-hidden="true"></i>
<main class="outlet" id="outlet"></main>
<div class="miniplayer hidden" data-mini role="button" tabindex="0" aria-label="${esc(t('player.nowPlaying'))}">
<div class="mini-dismiss" data-mini-dismiss aria-hidden="true"><span class="mini-dismiss-ic" data-dismiss-ic>${icon('close')}</span><span>${esc(t('player.dismissHint'))}</span></div>
<i class="mini-progress" data-mini-progress></i>
<div class="mini-cover" data-mini-cover>${icon('music')}</div>
<div class="mini-meta"><div class="mini-title" data-mini-title></div><div class="mini-artist" data-mini-artist></div></div>
<button class="icon-btn" data-mini-play aria-label="play/pause">${icon('play')}</button>
<button class="icon-btn" data-mini-next aria-label="next">${icon('next')}</button>
</div>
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
  else if (path.startsWith('/collections')) base = '/collections';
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
  let lastPct = -1, lastActive = null;
  const paint = () => {
    const { scan } = store.get().library;
    const active = ['scanning', 'reading'].includes(scan.status);
    const pct = active && scan.total ? Math.round(scan.done / scan.total * 100) : 0;
    if (active !== lastActive) { line.classList.toggle('hidden', !active); lastActive = active; }
    if (pct !== lastPct) { line.style.transform = `scaleX(${pct / 100})`; lastPct = pct; }
  };
  store.subscribe(['library'], paint, s => [s.library.scan.status, s.library.scan.done, s.library.scan.total]);
  paint();
}

function wireMini(shell) {
  const mini = $('[data-mini]', shell);
  const refs = {
    progress: $('[data-mini-progress]', shell), cover: $('[data-mini-cover]', shell),
    title: $('[data-mini-title]', shell), artist: $('[data-mini-artist]', shell),
    play: $('[data-mini-play]', shell), dismissIc: $('[data-dismiss-ic]', shell)
  };
  let shownId = null, currentPath = router.current();
  let drag = null, suppressClick = false, dismissing = false, lastArmed = false;
  let lastPlaying = null, lastPct = -1;
  const DRAG_START_PX = 10;

  /* Экраны-задачи: своя нижняя панель, мини-плеер не должен её перекрывать */
  const isTaskScreen = () =>
    currentPath === '/player' ||
    currentPath.startsWith('/track') ||
    currentPath.startsWith('/editor') ||
    currentPath.startsWith('/trim');

  function applyVisibility() {
    const tr = store.get().player.currentId && store.findTrack(store.get().player.currentId);
    const show = !!tr && !isTaskScreen();
    mini.classList.toggle('hidden', !show);
    document.documentElement.style.setProperty('--mini-inset', show ? 'calc(var(--mini-h) + var(--space-3))' : '0px');
  }
  function setArmed(armed) {
    if (armed === lastArmed) return;
    lastArmed = armed;
    mini.classList.toggle('is-armed', armed);
    refs.dismissIc.innerHTML = icon(armed ? 'trash' : 'close');
  }
  function clearSwipe() {
    if (mini.style.transform || mini.style.opacity) { mini.style.transform = ''; mini.style.opacity = ''; }
    if (mini.style.getPropertyValue('--swipe')) mini.style.removeProperty('--swipe');
    mini.classList.remove('is-armed');
    if (lastArmed) { lastArmed = false; refs.dismissIc.innerHTML = icon('close'); }
  }
  function paintProgress(p) {
    const pct = p.duration ? Math.min(1, p.position / p.duration) : 0;
    const r = Math.round(pct * 1000) / 1000;
    if (r !== lastPct) { refs.progress.style.transform = `scaleX(${r})`; lastPct = r; }
  }
  function paint() {
    const p = store.get().player;
    const tr = p.currentId && store.findTrack(p.currentId);
    applyVisibility();
    if (!tr) { shownId = null; return; }
    if (shownId !== tr.id) {
      shownId = tr.id;
      refs.title.textContent = tr.title;
      refs.artist.innerHTML = creditsHtml(tr);
      refs.artist.title = creditsText(tr);
      refs.cover.innerHTML = icon('music');
      tagService.ensureCover(tr).then(url => { if (url && shownId === tr.id) refs.cover.innerHTML = `<img src="${url}" alt="">`; });
    }
    if (p.playing !== lastPlaying) {
      lastPlaying = p.playing;
      refs.play.innerHTML = icon(p.playing ? 'pause' : 'play');
    }
    paintProgress(p);
    if (!drag && !dismissing) clearSwipe();
  }
  function resetStyles() { clearSwipe(); mini.classList.remove('is-dragging'); }

  function dismiss(dir) {
    if (dismissing) return;
    dismissing = true;
    console.log('[Mini] dismiss swipe →', dir > 0 ? 'right' : 'left');
    const snap = { ...store.get().player };
    const w = mini.offsetWidth || 320;
    mini.style.setProperty('--swipe', '1');
    mini.classList.add('is-armed');
    mini.style.transition = 'transform 190ms var(--ease), opacity 190ms var(--ease)';
    requestAnimationFrame(() => {
      mini.style.transform = `translate3d(${dir * (w + 80)}px,0,0)`;
      mini.style.opacity = '0';
    });
    setTimeout(() => {
      player.stopAll();
      mini.style.transition = '';
      resetStyles(); dismissing = false; shownId = null; lastPlaying = null; paint();
      toast(t('player.dismissed'), 'info', 6000, {
        label: t('toast.undo'),
        onClick: () => {
          if (!snap.currentId || !store.findTrack(snap.currentId)) return;
          store.setPlayer({ queue: (snap.queue || []).filter(id => store.findTrack(id)), repeat: snap.repeat || 'off', shuffle: !!snap.shuffle });
          player.playTrack(snap.currentId, { autoplay: snap.playing, position: snap.position || 0 });
        }
      });
    }, 200);
  }

  mini.addEventListener('pointerdown', e => {
    if (dismissing || e.button !== 0) return;
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: performance.now(), dx: 0, dy: 0, w: mini.offsetWidth || 320, active: false };
  });
  window.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.dx = e.clientX - drag.x0;
    drag.dy = e.clientY - drag.y0;
    if (!drag.active) {
      const ax = Math.abs(drag.dx), ay = Math.abs(drag.dy);
      if (ax > DRAG_START_PX && ax > ay) {
        drag.active = true;
        mini.classList.add('is-dragging');
        mini.style.transition = 'none';
        try { mini.setPointerCapture(e.pointerId); } catch {}
      } else if (ay > DRAG_START_PX * 1.5 && ay >= ax) { drag = null; return; }
      else return;
    }
    const p = clamp(Math.abs(drag.dx) / (drag.w * 0.4), 0, 1);
    mini.style.transform = `translate3d(${drag.dx}px,0,0)`;
    mini.style.opacity = String(1 - p * 0.35);
    mini.style.setProperty('--swipe', p.toFixed(3));
    setArmed(Math.abs(drag.dx) > drag.w * 0.35);
  }, { passive: true });

  function endDrag(e) {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    const wasActive = drag.active;
    const dx = drag.dx, dt = Math.max(1, performance.now() - drag.t0), v = dx / dt, w = drag.w;
    const cancelled = e && e.type === 'pointercancel';
    drag = null;
    if (!wasActive) { resetStyles(); return; }
    mini.classList.remove('is-dragging');
    mini.style.transition = 'transform 200ms var(--ease), opacity 200ms var(--ease)';
    const should = !cancelled && (Math.abs(dx) > w * 0.35 || (Math.abs(dx) > 24 && Math.abs(v) > 0.55));
    if (should) dismiss(dx >= 0 ? 1 : -1);
    else { clearSwipe(); setTimeout(() => { mini.style.transition = ''; }, 210); }
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 350);
  }
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  mini.addEventListener('click', e => {
    if (e.target.closest('[data-mini-play], [data-mini-next]')) return;
    if (suppressClick) { e.preventDefault(); e.stopPropagation(); return; }
    const id = store.get().player.currentId;
    if (id) router.navigate('/track/' + id);
  });
  refs.play.addEventListener('click', e => { e.stopPropagation(); if (!suppressClick) player.playPause(); });
  $('[data-mini-next]', shell).addEventListener('click', e => { e.stopPropagation(); if (!suppressClick) player.next(); });
  mini.addEventListener('keydown', e => { if (e.key === 'Enter') { const id = store.get().player.currentId; if (id) router.navigate('/track/' + id); } });
  window.addEventListener('onyx:route', e => { currentPath = e.detail.path; applyVisibility(); });

  store.subscribe(['player', 'library'], paint, s => [s.player.currentId, s.player.playing, s.library.tracks]);
  store.subscribePosition(paintProgress);
  paint();
}

function notFoundView(outlet) {
  const el = document.createElement('section');
  el.className = 'view';
  el.innerHTML = `<div class="empty"><div class="empty-art">${icon('alert')}</div>
<div class="empty-title">${esc(t('error.notFound'))}</div><div class="empty-text">${esc(t('error.notFoundText'))}</div>
<div class="empty-actions"><button class="btn btn-primary" data-home>${esc(t('error.home'))}</button></div></div>`;
  outlet.appendChild(el);
  $('[data-home]', el).addEventListener('click', () => router.navigate('/library'));
  return () => {};
}

async function boot() {
  console.log(`[Onyx] boot v${APP_VERSION}, native=${isNative()}`);
  try {
    perf.init();
    const s = store.get().settings;
    applyTheme(s.theme, s.mode); applyDensity(s.density); setLocale(s.language);
    await db.init();
    try {
      const src = await db.kv.get('source');
      if (src && src.kind === 'demo') {
        await db.tracks.clear(); await db.demo.clear(); await db.kv.set('source', null);
        console.log('[Onyx] legacy demo-библиотека удалена');
      }
    } catch (e) { console.warn('[Onyx] demo cleanup', e); }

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

    const tracks = await db.tracks.getAll();
    const source = (await db.kv.get('source')) || null;
    store.setTracks(tracks, source);
    await collectionService.init();

    const shell = buildShell();
    wireScanline(shell); wireMini(shell); wireNav(shell);
    window.addEventListener('onyx:route', e => syncNav(e.detail.path));

    await fileService.init();
    fileService.restoreWeb();
    player.init();
    spectrum.init();
    equalizerService.init().catch(e => console.warn('[Onyx] equalizer init', e));

    router.register('/library', libraryView.mount, t('library.title'));
    router.register('/collections', collectionsView.mount, t('collections.title'));
    router.register('/collections/:id', collectionsView.mount, t('collections.title'));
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
    router.start($('#outlet', shell));
    syncNav(router.current());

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

    requestAnimationFrame(() => {
      const splash = $('#splash');
      if (splash) { splash.classList.add('is-done'); setTimeout(() => splash.remove(), 500); }
    });
    window.__ONYX__ = { store, db, player, router, perf, version: APP_VERSION };
  } catch (e) {
    console.error('[Onyx] фатальная ошибка boot', e);
    $('#app').innerHTML = `<div class="empty" style="height:100%"><div class="empty-title">Onyx не смог запуститься</div><div class="empty-text">${esc(String(e && e.message || e))}</div></div>`;
  }
}
boot();