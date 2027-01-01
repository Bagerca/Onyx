// js/views/player/screenTemplate.js
/* ============================================================
ONYX · Разметка экрана «Сейчас играет» (полный и пустой).
Классы и data-атрибуты — контракт с CSS (player-screen/cover/
info/controls/sliders/sheet) и модулями экрана (backdrop/cover/
coverPulse/info/progress/transport/actions).
ИНВАРИАНТ ПЕРВОГО КАДРА: ensureStyles() зовётся ПЕРВОЙ строкой
обоих билдеров — листы обязаны быть в документе ДО создания
DOM. Инлайн-критикал удалён (criticalCss.js): геометрия живёт
только в статических листах, ensureStyles лишь добирает <link>.
КОНТУРНЫЙ ПУЛЬС: внутри .pv-cover-pulse живут обложка (z1),
неоновый кант [data-pulse-rim] (z2), внешнее свечение
[data-pulse-glow] (z3) и canvas [data-pulse] (z4).
SAFE-ЗОНА: .pv-cover-wrap несёт padding под весь эффект и
увеличенный max-width — скролл-контейнер не срезает свечение.
ПОЛЗУНКИ v5: заполнение — НЕ отдельный элемент. Дорожка — ОДИН
узел, её фон — градиент с жёсткой остановкой по --pv-p/--pv-v
(владелец — css/player-sliders.css). Скругление делает
border-radius самого фона дорожки: ни clip-path, ни дочерних
слоёв, ни трансформов — класс багов клип-композитинга Android
WebView устранён конструктивно (паттерн .range, как у Spotify /
YouTube Music). Кончик — ОБЩАЯ разметка tipMarkup()
(components/sliderTip.js), кожа .onyx-tip* в controls.css.
Бусина перемотки — отдельный слой ВНЕ дорожки, инсетнута на
радиус: её центр совпадает с центром колпачка на 0% и 100%.
ИЗМЕНЕНО (ПЕРЕСБОРКА ШАПКИ): нижний блок <nav class="pv-actions">
(чипы «Теги»/«Обрезать») УДАЛЁН — действия открываются из меню
кнопки настроек. В шапке справа теперь ДВЕ кнопки в обёртке
.pv-head-side: настройки (data-settings, иконка settings) и
очередь (data-queue, бейдж сохранён). Шапка — grid 1fr auto 1fr
(player-screen.css): титул строго по центру, «Назад» слева.
УНИФИКАЦИЯ: пустое состояние строит components/emptyState.js
(buildEmpty не менялся; его CTA наследует кожу .pv-chip).
============================================================ */
import router from '../../router.js';
import { icon } from '../../utils/icons.js';
import { esc } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';
import { emptyState } from '../../components/emptyState.js';
import { tipMarkup } from '../../components/sliderTip.js';
import { ensureStyles } from './criticalCss.js';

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
<div class="pv-head-side">
<button class="pv-icon-btn" data-settings type="button" aria-label="${esc(t('player.settings'))}" title="${esc(t('player.settings'))}">${icon('settings')}</button>
<button class="pv-icon-btn pv-queue-btn" data-queue type="button" aria-label="${esc(t('player.queue'))}">
${icon('queue')}<span class="pv-queue-badge" data-qbadge hidden>0</span>
</button>
</div>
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
<div class="pv-seek-track" aria-hidden="true"></div>
${tipMarkup()}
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
<div class="pv-vol-track" aria-hidden="true"></div>
${tipMarkup()}
<input class="pv-vol" data-vol type="range" min="0" max="100" step="1" value="50"
aria-label="${esc(t('player.volume'))}">
</div>
<span class="pv-vol-pct" data-vol-pct>50%</span>
</div>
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

export default { buildScreen, buildEmpty };