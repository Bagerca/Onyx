// js/views/player/dom.js
/* ============================================================
   ONYX · Каркас экрана «Сейчас играет».
   Стили разделены по ответственности и грузятся тремя ссылками:
     player-screen.css   корень / фон / шапка / обложка / инфо
     player-controls.css прогресс / транспорт / громкость / чипы
     player-sheet.css    шторка очереди
   Инлайн-критикал дублирует структурную часть на случай, если
   файл стилей не доехал до сборки.

   ФОН: симметричный оверскан (50% + translate + scale).
   НАВИГАЦИЯ: --pv-bottom = реальная высота таб-бара.
   SEEK: thumb живёт в carrier-слое (translateX от --pv-p),
   чтобы кадр не трогал layout.
   ============================================================ */
import { icon } from '../../utils/icons.js';
import { esc } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';

const CSS_VERSION = '6';
const CSS_FILES = [
  ['onyx-pv-screen-css', 'css/player-screen.css'],
  ['onyx-pv-controls-css', 'css/player-controls.css'],
  ['onyx-pv-sheet-css', 'css/player-sheet.css']
];

function ensureStyles() {
  try {
    if (!document.getElementById('onyx-pv-critical')) {
      const st = document.createElement('style');
      st.id = 'onyx-pv-critical';
      st.textContent = [
        '.pv-root{position:fixed;left:0;right:0;top:0;bottom:var(--pv-bottom,calc(var(--nav-h) + var(--safe-b)));display:flex;flex-direction:column;overflow:hidden;z-index:45}',
        '.pv-bg{position:absolute;inset:0;overflow:hidden;pointer-events:none}',
        '.pv-bg img{position:absolute;top:50%;left:50%;right:auto;bottom:auto;width:100%;height:100%;min-width:100%!important;min-height:100%!important;max-width:none!important;max-height:none!important;object-fit:cover;object-position:center;transform:translate(-50%,-50%) scale(1.2)}',
        '.pv-bg img.is-raw{transform:translate(-50%,-50%) scale(1.34)}',
        '.pv-cover img{max-width:none!important;max-height:none!important;object-fit:cover}',
        '.pv-scroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-width:none}',
        '.pv-scroll::-webkit-scrollbar{width:0;height:0;display:none}',
        '.pv-transport{display:flex;align-items:center;justify-content:center}',
        '.pv-actions{display:grid;grid-template-columns:1fr 1fr}'
      ].join('');
      document.head.appendChild(st);
    }
    for (const [id, href] of CSS_FILES) {
      const want = href + '?v=' + CSS_VERSION;
      let link = document.getElementById(id);
      if (link) {
        if (link.getAttribute('href') !== want) link.setAttribute('href', want);
        continue;
      }
      link = document.createElement('link');
      link.id = id;
      link.rel = 'stylesheet';
      link.href = want;
      link.onerror = () => console.warn('[PlayerScreen] ' + href + ' не загружен — работает инлайн-критикал');
      document.head.appendChild(link);
    }
  } catch (e) {
    console.warn('[PlayerScreen] стили не подключены:', e && e.message);
  }
}

export function buildScreen() {
  ensureStyles();
  const root = document.createElement('section');
  root.className = 'pv-root';
  root.tabIndex = -1;
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Сейчас играет');
  /* TODO: Future Enhancement — слот под визуализатор между обложкой и прогрессом. */
  root.innerHTML = `
    <div class="pv-bg" aria-hidden="true">
      <img class="pv-bg-img" data-bd-a alt="">
      <img class="pv-bg-img" data-bd-b alt="">
      <div class="pv-bg-aurora"></div>
      <div class="pv-bg-dim"></div>
    </div>
    <header class="pv-head">
      <button class="pv-icon-btn" data-back type="button" aria-label="${esc(t('editor.back'))}">${icon('back')}</button>
      <div class="pv-head-mid">
        <span class="pv-head-title">${esc(t('player.nowPlaying'))}</span>
      </div>
      <button class="pv-icon-btn pv-queue-btn" data-queue type="button" aria-label="${esc(t('player.queue'))}">
        ${icon('queue')}<span class="pv-queue-badge" data-qbadge hidden>0</span>
      </button>
    </header>
    <div class="pv-scroll" data-scroll>
      <div class="pv-stage">
        <div class="pv-cover-wrap" data-cover-wrap>
          <div class="pv-cover" data-cover>
            <div class="pv-cover-ph" data-cover-ph>${icon('music')}</div>
            <span class="eq is-paused" data-eq aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>
          </div>
        </div>
        <div class="pv-info">
          <h1 class="pv-title" data-title></h1>
          <p class="pv-artist" data-artist></p>
          <div class="pv-tags" data-tags></div>
        </div>
        <div class="pv-progress" data-progress>
          <div class="pv-seek-wrap" data-seek-wrap>
            <div class="pv-seek-track" aria-hidden="true">
              <div class="pv-seek-fill"></div>
              <div class="pv-seek-thumb-carrier"><i class="pv-seek-thumb"></i></div>
            </div>
            <input class="pv-seek" data-seek type="range" min="0" max="1000" step="1" value="0" aria-label="Перемотка">
            <div class="pv-bubble" data-bubble hidden>0:00</div>
          </div>
          <div class="pv-times"><span data-cur>0:00</span><span data-dur>0:00</span></div>
        </div>
        <div class="pv-transport" role="group" aria-label="Управление воспроизведением">
          <button class="pv-tbtn pv-tbtn--mode" data-shuffle type="button" aria-pressed="false"
                  aria-label="${esc(t('player.shuffle.off'))}">${icon('shuffle')}</button>
          <button class="pv-tbtn pv-tbtn--main" data-prev type="button" aria-label="Предыдущий трек">${icon('prev')}</button>
          <button class="pv-tbtn pv-tbtn--play" data-play data-state="play" type="button" aria-label="Воспроизвести">${icon('play')}</button>
          <button class="pv-tbtn pv-tbtn--main" data-next type="button" aria-label="Следующий трек">${icon('next')}</button>
          <button class="pv-tbtn pv-tbtn--mode" data-repeat type="button" aria-pressed="false" aria-label="Повтор выключен">
            ${icon('repeat')}<b class="pv-repeat-one" data-repeat-one hidden>1</b>
          </button>
        </div>
        <div class="pv-volume">
          <button class="pv-icon-btn pv-vol-btn" data-mute type="button" aria-label="${esc(t('player.mute'))}">${icon('volume')}</button>
          <div class="pv-vol-wrap" data-vol-wrap>
            <div class="pv-vol-track" aria-hidden="true"><div class="pv-vol-fill"></div></div>
            <input class="pv-vol" data-vol type="range" min="0" max="100" step="1" value="50"
                   aria-label="${esc(t('player.volume'))}">
          </div>
          <span class="pv-vol-pct" data-vol-pct>50%</span>
        </div>
        <nav class="pv-actions" data-actions aria-label="Действия с треком">
          <button class="pv-chip" data-act="tags" type="button">${icon('tag')}<span>${esc(t('player.editTags'))}</span></button>
          <button class="pv-chip" data-act="trim" type="button">${icon('scissors')}<span>${esc(t('player.trim'))}</span></button>
        </nav>
      </div>
    </div>`;
  return root;
}

export function buildEmpty(text) {
  ensureStyles();
  const root = document.createElement('section');
  root.className = 'pv-root pv-root--empty';
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Сейчас играет');
  root.innerHTML = `
    <div class="pv-bg" aria-hidden="true"><div class="pv-bg-dim"></div></div>
    <header class="pv-head">
      <button class="pv-icon-btn" data-back type="button" aria-label="${esc(t('editor.back'))}">${icon('back')}</button>
      <div class="pv-head-mid"><span class="pv-head-title">${esc(t('player.nowPlaying'))}</span></div>
      <span class="pv-icon-btn pv-head-spacer" aria-hidden="true"></span>
    </header>
    <div class="pv-scroll">
      <div class="pv-empty">
        <div class="pv-empty-art">${icon('music')}</div>
        <p class="pv-empty-text">${esc(text)}</p>
        <button class="pv-chip pv-empty-cta" data-lib type="button">${icon('music')}<span>${esc(t('player.empty.cta'))}</span></button>
      </div>
    </div>`;
  return root;
}

export function mountPortal(el) {
  document.body.appendChild(el);
  return () => { try { el.remove(); } catch { /* noop */ } };
}

/* Нижний инсет: меряем реальную позицию таб-бара и отдаём корню
   через --pv-bottom. Пересчёт на resize / роут / смену плотности. */
export function bindBottomInset(root) {
  const SEL = '.tab-bar, .bottom-nav, .shell > nav, nav.tabbar';
  let nav = null, ro = null, raf = 0;
  const apply = () => {
    raf = 0;
    nav = (nav && nav.isConnected) ? nav : document.querySelector(SEL);
    let px = 0;
    if (nav) {
      const r = nav.getBoundingClientRect();
      px = Math.max(0, window.innerHeight - r.top);
    } else {
      const cs = getComputedStyle(document.documentElement);
      px = (parseFloat(cs.getPropertyValue('--nav-h')) || 64);
    }
    root.style.setProperty('--pv-bottom', px + 'px');
  };
  const schedule = () => { if (!raf) raf = requestAnimationFrame(apply); };
  apply();
  window.addEventListener('resize', schedule);
  window.addEventListener('onyx:route', schedule);
  window.addEventListener('onyx:density', schedule);
  try {
    nav = document.querySelector(SEL);
    if (nav && 'ResizeObserver' in window) { ro = new ResizeObserver(schedule); ro.observe(nav); }
  } catch (e) { console.warn('[PlayerScreen] bottom inset observer', e && e.message); }
  return () => {
    if (raf) cancelAnimationFrame(raf);
    window.removeEventListener('resize', schedule);
    window.removeEventListener('onyx:route', schedule);
    window.removeEventListener('onyx:density', schedule);
    if (ro) ro.disconnect();
  };
}