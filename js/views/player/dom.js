// js/views/player/dom.js
/* ============================================================
ONYX · Каркас экрана «Сейчас играет».
ФИКС «ПЕРВЫЕ СЕКУНДЫ ВИСТЯТ ИКОНКИ»:
листы плеера грузятся ВМЕСТЕ с документом (index.html, те же id),
а не в момент монтирования экрана — иначе DOM вставлялся сразу,
CSS приезжал позже, и кадр-другой иконки раздувались до
натуральных размеров. ensureStyles() только добирает лист,
которого нет (dev/hot-reload), существующий не переподключает.
Инлайн-критикал вставляется ПЕРЕД первым листом плеера: иначе
он перебивал бы канонические правила равной спецификой.
РАЗДЕЛЕНИЕ СТИЛЕЙ: player-screen (оболочка) → player-cover
(обложка + пульс) → player-info (заголовок/кредиты/чипы) →
player-controls → player-sheet. Порядок в CSS_FILES совпадает
с порядком <link> в index.html.
КОНТУРНЫЙ ПУЛЬС v3: внутри .pv-cover-pulse живут обложка (z1),
неоновый кант [data-pulse-rim] (z2), внешнее свечение
[data-pulse-glow] (z3, прозрачный фон — арт не перекрывает) и
canvas [data-pulse] (z4). Кант/свечение — РЕАЛЬНЫЕ узлы:
coverPulse пишет им opacity напрямую, без инвалидации стиля
всего поддерева через наследуемую custom-property.
SAFE-ЗОНА: .pv-cover-wrap несёт padding под весь эффект и
увеличенный max-width — скролл-контейнер больше не срезает
свечение и обложку сверху. Геометрия продублирована в критикале,
поэтому первый кадр уже правильный.
УНИФИКАЦИЯ: пустое состояние строит components/emptyState.js.

ПИЛЮЛЬНЫЕ ПОЛЗУНКИ + КЛИП СВЕЧЕНИЯ.
Разметка дорожки разделена на три слоя-соседа:
· .pv-seek-track  — пилюля с overflow:hidden, внутри fill (scaleX);
· .pv-seek-soft   — клип по краям дорожки, внутри carrier
  (translateX) с хвостом, сходом, ореолом и круглым колпачком;
· .pv-seek-thumb-carrier — бусина ВНЕ клипа (она обязана
  выступать за дорожку, как у любого слайдера).
Раньше хвост лежал в одном carrier'е с бусиной и на малой
позиции вылезал за левый край полосы — теперь его режет клип.
Громкость получила тот же колпачок (.pv-vol-cap): конец
заполнения круглый на любой позиции и на всех устройствах.
============================================================ */
import router from '../../router.js';
import { icon } from '../../utils/icons.js';
import { esc } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';
import { emptyState } from '../../components/emptyState.js';

/* id → путь. Совпадают со статическими <link> в index.html.
Порядок = порядок каскада. */
const CSS_FILES = [
['onyx-pv-screen-css', 'css/player-screen.css'],
['onyx-pv-cover-css', 'css/player-cover.css'],
['onyx-pv-info-css', 'css/player-info.css'],
['onyx-pv-controls-css', 'css/player-controls.css'],
['onyx-pv-sheet-css', 'css/player-sheet.css']
];

/* Сравнение без query: статический лист и наш href — один файл. */
function sameHref(link, href) {
const cur = String(link.getAttribute('href') || '').split('?')[0];
return cur === String(href).split('?')[0];
}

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
'.pv-scroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-width:none}',
'.pv-scroll::-webkit-scrollbar{width:0;height:0;display:none}',
'.pv-head{display:flex;align-items:center;justify-content:space-between}',
'.pv-stage{width:100%;max-width:460px;margin:0 auto;display:flex;flex-direction:column}',
/* safe-зона эффекта: значения совпадают с player-cover.css */
'.pv-cover-wrap{--pv-pulse-outset:clamp(13px,3.8vw,18px);--pv-safe:calc(var(--pv-pulse-outset) + 15px);width:100%;max-width:calc(var(--player-cover) + var(--pv-safe) * 2);padding:var(--pv-safe);align-self:center}',
'.pv-cover-pulse{position:relative;width:100%;isolation:isolate}',
'.pv-cover{position:relative;z-index:1;width:100%;aspect-ratio:1;overflow:hidden}',
'.pv-cover img{max-width:none!important;max-height:none!important;object-fit:cover}',
'.pv-cover-ph{position:absolute;inset:0;display:grid;place-items:center}',
'.pv-cover-ph svg{width:30%;height:30%}',
'.pv-pulse-rim{position:absolute;inset:0;z-index:2;border-radius:var(--radius-xl);opacity:0;pointer-events:none}',
'.pv-pulse-glow{position:absolute;inset:0;z-index:3;border-radius:var(--radius-xl);background:transparent;opacity:0;pointer-events:none}',
'.pv-pulse{position:absolute;inset:calc(-1 * var(--pv-pulse-outset,15px));width:calc(100% + var(--pv-pulse-outset,15px) * 2);height:calc(100% + var(--pv-pulse-outset,15px) * 2);z-index:4;pointer-events:none}',
'.pv-icon-btn{display:grid;place-items:center;width:var(--tap);height:var(--tap);flex:none}',
'.pv-icon-btn svg{width:var(--icon);height:var(--icon)}',
'.pv-transport{display:flex;align-items:center;justify-content:center}',
'.pv-tbtn{display:grid;place-items:center;flex:none}',
'.pv-tbtn svg{width:var(--icon);height:var(--icon)}',
'.pv-tbtn--mode{width:var(--tap);height:var(--tap)}',
'.pv-tbtn--main{width:var(--ctrl-btn);height:var(--ctrl-btn)}',
'.pv-tbtn--play{width:var(--play-btn);height:var(--play-btn)}',
'.pv-progress{display:flex;flex-direction:column}',
/* дорожка-пилюля + клип мягкого слоя: геометрия первого кадра */
'.pv-seek-wrap{--pv-track-h:4px;position:relative;height:var(--tap-s)}',
'.pv-seek-track,.pv-vol-track{position:absolute;left:0;right:0;top:50%;height:var(--pv-track-h);transform:translateY(-50%);border-radius:999px;overflow:hidden}',
'.pv-seek-fill,.pv-vol-fill{position:absolute;inset:0;transform-origin:left center}',
'.pv-seek-fill{transform:scaleX(var(--pv-p,0))}',
'.pv-vol-fill{transform:scaleX(var(--pv-v,.5))}',
'.pv-seek-soft,.pv-vol-soft{position:absolute;left:0;right:0;top:50%;height:calc(var(--pv-track-h) * 6);transform:translateY(-50%);overflow:hidden;pointer-events:none}',
'.pv-seek-soft-carrier{position:absolute;inset:0;transform:translateX(calc(var(--pv-p,0) * 100%))}',
'.pv-vol-soft-carrier{position:absolute;inset:0;transform:translateX(calc(var(--pv-v,.5) * 100%))}',
'.pv-seek-thumb-carrier{position:absolute;left:0;right:0;top:50%;height:0;pointer-events:none;transform:translateX(calc(var(--pv-p,0) * 100%))}',
'.pv-seek-halo,.pv-seek-trail,.pv-seek-spill,.pv-seek-cap,.pv-vol-cap{position:absolute;top:50%;pointer-events:none}',
'.pv-volume{display:flex;align-items:center}',
'.pv-vol-wrap{--pv-track-h:4px;position:relative;height:var(--tap-s);min-width:0}',
'.pv-actions{display:grid;grid-template-columns:1fr 1fr}',
'.pv-chip{display:flex;align-items:center;justify-content:center;min-height:var(--tap)}',
'.pv-chip svg{width:var(--icon-s);height:var(--icon-s)}',
'.pv-info{display:flex;flex-direction:column;align-items:center;text-align:center}',
'.pv-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}',
'.pv-empty-art svg{width:clamp(48px,16vw,72px);height:clamp(48px,16vw,72px)}'
].join('');
/* СТРОГО до листов плеера: иначе критикал перебивает канон
равной спецификой (десктопная сетка .pv-stage и др.). */
const first = document.getElementById(CSS_FILES[0][0]);
if (first && first.parentNode === document.head) document.head.insertBefore(st, first);
else document.head.appendChild(st);
}
for (const [id, href] of CSS_FILES) {
const link = document.getElementById(id);
if (link) {
/* Лист уже в документе (index.html) — ничего не трогаем,
повторная запись href = повторный запрос и мигание. */
if (!sameHref(link, href)) link.setAttribute('href', href);
continue;
}
const fallback = document.createElement('link');
fallback.id = id;
fallback.rel = 'stylesheet';
fallback.href = href;
fallback.onerror = () => console.warn('[PlayerScreen] ' + href + ' не загружен — работает инлайн-критикал');
document.head.appendChild(fallback);
console.warn('[PlayerScreen] лист не найден в index.html, добран на месте:', href);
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
<div class="pv-cover-pulse" data-cover-pulse>
<div class="pv-cover" data-cover>
<div class="pv-cover-ph" data-cover-ph>${icon('music')}</div>
</div>
<i class="pv-pulse-rim" data-pulse-rim aria-hidden="true"></i>
<i class="pv-pulse-glow" data-pulse-glow aria-hidden="true"></i>
<canvas class="pv-pulse" data-pulse aria-hidden="true"></canvas>
</div>
</div>
<div class="pv-info">
<h1 class="pv-title" data-title></h1>
<p class="pv-artist" data-artist></p>
<div class="pv-tags" data-tags></div>
</div>
<div class="pv-progress" data-progress>
<div class="pv-seek-wrap" data-seek-wrap>
<div class="pv-seek-track" aria-hidden="true"><div class="pv-seek-fill"></div></div>
<div class="pv-seek-soft" aria-hidden="true">
<i class="pv-seek-soft-carrier">
<i class="pv-seek-trail"></i>
<i class="pv-seek-spill"></i>
<i class="pv-seek-halo"></i>
<i class="pv-seek-cap"></i>
</i>
</div>
<div class="pv-seek-thumb-carrier" aria-hidden="true"><i class="pv-seek-thumb"></i></div>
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
<div class="pv-vol-soft" aria-hidden="true"><i class="pv-vol-soft-carrier"><i class="pv-vol-cap"></i></i></div>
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
<div class="pv-scroll" data-scroll></div>`;
root.querySelector('[data-scroll]').appendChild(emptyState({
cls: 'pv-empty',
icon: 'music',
text,
artCls: 'pv-empty-art',
textCls: 'pv-empty-text',
/* Обёртка наследует сайзинг CTA: ширина кнопки остаётся 260px. */
actionsCls: 'pv-empty-cta',
actionCls: 'pv-chip pv-empty-cta',
actions: [{ label: t('player.empty.cta'), icon: 'music', onClick: () => router.navigate('/library') }],
}));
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