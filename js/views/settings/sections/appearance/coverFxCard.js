// js/views/settings/sections/appearance/coverFxCard.js
/* ============================================================
ONYX · Карточка «Переход обложки» — выбор шейдера с ЖИВЫМ превью.
Выделено в отдельный модуль по образцу appearance/colorsCard.js:
секция оформления не должна знать внутренностей превью.

ГЛАВНОЕ: превью — НЕ отдельная реализация. Карточка зовёт ТОТ ЖЕ
mountShader(), что и экран плеера, и подсовывает ему два <img> с
процедурными обложками (utils/demoCover.js, офлайн, без ассетов).
Значит превью показывает ровно тот код, который сработает на плеере:
тот же свип, тот же протокол finish, тот же fallback. Дублирования
шейдерной логики нет (инвариант 6).

СОСТАВ:
· сцена-превью: обложка A ⇄ B, канвас шейдера поверх, полоса
  прогресса и кнопка повтора;
· имя + описание выбранного эффекта и честный индикатор движка
  (WebGL / Кроссфейд);
· чипы выбора — строятся ИЗ РЕЕСТРА, поэтому новый эффект появляется
  в UI сам (язык чипов общий с пресетами эквалайзера);
· длительность (общий множитель темпа), автопоказ, показать /
  случайный / сбросить.

СОСТОЯНИЕ: выбор и темп живут в shaderTransition/prefs.js
(localStorage) — единственный источник правды; карточка их только
читает и пишет. Событие 'onyx:coverfx' синхронизирует живые инстансы.

НАДЁЖНОСТЬ И РЕСУРСЫ:
· нет WebGL / выбран «без шейдера» → честный CSS-кроссфейд и плашка
  с объяснением, выбор при этом сохраняется;
· canvas недоступен → карточка остаётся рабочей (выбор сохраняется),
  превью показывает понятное сообщение, а не пустой квадрат;
· автопоказ замирает, когда карточка вне вьюпорта (IntersectionObserver)
  или вкладка в фоне — ноль холостой GL-работы и батареи;
· prefers-reduced-motion выключает автопоказ по умолчанию (ручной
  повтор остаётся);
· watchdog снимает залипший флаг busy, если переход не финализировался;
· destroy гасит таймеры, наблюдатели, слушатели, GL и objectURL.
============================================================ */
import { sectionCard, rangeRow, toggleRow, actionsRow, hintText } from '../../../../components/controls.js';
import {
  mountShader, SHADER_EFFECTS, NO_EFFECT, DEFAULT_EFFECT,
  readPref, savePref, readSpeed, saveSpeed,
} from '../../../../components/shaderTransition.js';
import { demoCoverBlob } from '../../../../utils/demoCover.js';
import { createTimers } from '../../../../utils/timers.js';
import { icon } from '../../../../utils/icons.js';
import { esc, clamp } from '../../../../utils/helpers.js';
import { t } from '../../../../utils/strings.js';
import { toast } from '../../../../components/modal.js';
import perf from '../../../../utils/perf.js';

const DWELL_MS = 1250;          // пауза между автопоказами
const FADE_MS = 460;            // длительность простого кроссфейда
const MIN_MS = 200;             // совпадает с полом фасада
const SPEED_MIN = 0.5;
const SPEED_MAX = 2.0;
const BUSY_WATCHDOG_MS = 5000;

const toSlider = s => clamp((s - SPEED_MIN) / (SPEED_MAX - SPEED_MIN), 0, 1);
const fromSlider = v => SPEED_MIN + clamp(v, 0, 1) * (SPEED_MAX - SPEED_MIN);

export function createCoverFxCard() {
  let alive = true;
  let ready = false;
  let busy = false;
  let busyAt = 0;
  let showA = true;
  let inView = true;
  let io = null;
  let urlA = null;
  let urlB = null;
  let current = readPref();

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  let auto = !reduce.matches;

  const timers = createTimers({ label: 'CoverFx', isAlive: () => alive });
  const ids = [...Object.keys(SHADER_EFFECTS), NO_EFFECT];
  const isKnown = id => ids.indexOf(id) >= 0;

  const nameOf = id => (id === NO_EFFECT ? t('coverFx.none') : t(SHADER_EFFECTS[id].labelKey));
  const descOf = id => (id === NO_EFFECT ? t('coverFx.noneDesc') : t(SHADER_EFFECTS[id].descKey));
  const iconOf = id => (id === NO_EFFECT ? 'close' : (SHADER_EFFECTS[id].icon || 'wave'));
  const baseMs = id => (id === NO_EFFECT ? FADE_MS : (Number(SHADER_EFFECTS[id].duration) || 680));
  const durationOf = id => Math.max(MIN_MS, Math.round(baseMs(id) * readSpeed()));

  /* ---------- разметка ---------- */
  const card = sectionCard(t('coverFx.title'), 'sparkle');

  const hero = document.createElement('div');
  hero.className = 'cfx-hero';
  hero.innerHTML = `
<div class="cfx-stage is-loading" data-stage>
<img class="cfx-img" data-a alt="" decoding="async">
<img class="cfx-img" data-b alt="" decoding="async">
<i class="cfx-meter" data-meter aria-hidden="true"></i>
<button type="button" class="cfx-replay" data-replay aria-label="${esc(t('coverFx.replay'))}" title="${esc(t('coverFx.replay'))}">${icon('refresh')}</button>
</div>
<div class="cfx-meta">
<div class="cfx-line">
<b class="cfx-name" data-name></b>
<span class="cfx-pill" data-pill>${icon('wave')}<span data-pill-text></span></span>
</div>
<p class="cfx-desc" data-desc></p>
<p class="cfx-note hidden" data-note>${icon('info')}<span data-note-text></span></p>
</div>`;

  const stage = hero.querySelector('[data-stage]');
  const imgA = hero.querySelector('[data-a]');
  const imgB = hero.querySelector('[data-b]');
  const meter = hero.querySelector('[data-meter]');
  const replayBtn = hero.querySelector('[data-replay]');
  const nameEl = hero.querySelector('[data-name]');
  const descEl = hero.querySelector('[data-desc]');
  const pillEl = hero.querySelector('[data-pill]');
  const pillText = hero.querySelector('[data-pill-text]');
  const noteEl = hero.querySelector('[data-note]');
  const noteText = hero.querySelector('[data-note-text]');

  const chips = document.createElement('div');
  chips.className = 'chips cfx-chips';
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', t('coverFx.title'));
  chips.innerHTML = ids.map(id =>
    `<button type="button" class="chip" data-fx="${esc(id)}" aria-pressed="false">${icon(iconOf(id))}<span>${esc(nameOf(id))}</span></button>`
  ).join('');

  /* Превью — ТОТ ЖЕ фасад, что на экране плеера. */
  const shader = mountShader(stage);

  const duration = rangeRow({
    name: t('coverFx.duration'),
    desc: t('coverFx.durationDesc'),
    value: toSlider(readSpeed()),
    format: v => t('coverFx.ms', { n: Math.max(MIN_MS, Math.round(baseMs(current) * fromSlider(v))) }),
    onChange: v => {
      saveSpeed(fromSlider(v));
      paintSelection();
      requestPlay(520);   // показываем новый темп, не дёргая на каждый пиксель
    },
  });

  const autoRow = toggleRow({
    name: t('coverFx.auto'),
    desc: t('coverFx.autoDesc'),
    value: auto,
    onChange: v => {
      auto = !!v;
      console.log('[CoverFx] автопоказ:', auto ? 'вкл' : 'выкл');
      if (auto) requestPlay(120);
    },
  });

  const actions = actionsRow([
    { icon: 'play', label: t('coverFx.play'), kind: 'primary', onClick: () => requestPlay(0) },
    { icon: 'shuffle', label: t('coverFx.random'), onClick: pickRandom },
    { icon: 'refresh', label: t('coverFx.reset'), onClick: resetAll },
  ]);

  const hint = hintText(
    t('coverFx.hint') + (perf.isLow() ? ' ' + t('coverFx.hintEco') : '')
  );

  card.add(hero, chips, duration, autoRow, actions, hint);

  /* ---------- покраска состояния ---------- */
  function paintEngine() {
    const gl = current !== NO_EFFECT && shader.available;
    pillText.textContent = gl ? t('coverFx.engine.gl') : t('coverFx.engine.fade');
    pillEl.classList.toggle('is-ok', gl);
    if (!ready) return;
    if (current === NO_EFFECT) showNote('');
    else if (!shader.available) showNote(t('coverFx.noGl'));
    else showNote('');
  }

  function paintSelection() {
    chips.querySelectorAll('[data-fx]').forEach(b => {
      const on = b.dataset.fx === current;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    nameEl.textContent = nameOf(current);
    descEl.textContent = descOf(current);
    duration.set(toSlider(readSpeed()));
    paintEngine();
  }

  function showNote(text) {
    noteText.textContent = text || '';
    noteEl.classList.toggle('hidden', !text);
  }

  /* ---------- полоса прогресса (CSS-transition, без rAF) ---------- */
  function runMeter(ms) {
    meter.style.transition = 'none';
    meter.style.transform = 'scaleX(0)';
    meter.style.opacity = '1';
    requestAnimationFrame(() => {
      if (!alive) return;
      meter.style.transition = 'transform ' + ms + 'ms linear';
      meter.style.transform = 'scaleX(1)';
    });
  }

  function hideMeter() {
    timers.later(() => { if (alive) meter.style.opacity = '0'; }, 240);
  }

  /* ---------- цикл превью ---------- */
  function settle(from, to) {
    if (!alive) return;
    to.style.transition = 'none';
    to.style.opacity = '1';
    showA = (to === imgA);
    timers.later(() => { if (alive) from.style.opacity = '0'; }, 60);
    busy = false;
    paintEngine();
    hideMeter();
    scheduleNext();
  }

  function crossfade(from, to, ms) {
    const dur = clamp(ms, 200, 1200);
    to.style.transition = 'opacity ' + dur + 'ms var(--ease)';
    requestAnimationFrame(() => { if (alive) to.style.opacity = '1'; });
    timers.later(() => { if (alive) settle(from, to); }, dur + 40);
  }

  function play() {
    if (!alive || !ready || busy || document.hidden || !inView) return;
    busy = true;
    busyAt = Date.now();
    const from = showA ? imgA : imgB;
    const to = showA ? imgB : imgA;
    to.style.transition = 'none';
    to.style.opacity = '0';
    const ms = durationOf(current);
    runMeter(ms);
    let ok = false;
    try {
      ok = shader.transition(from, to, { onFinish: () => settle(from, to) });
    } catch (e) {
      console.warn('[CoverFx] переход не запустился:', e && e.message);
      ok = false;
    }
    if (!ok) crossfade(from, to, ms);
  }

  function requestPlay(delay = 0) {
    if (!alive || !ready) return;
    timers.later(() => {
      if (!alive || !ready) return;
      if (busy) {
        if (Date.now() - busyAt > BUSY_WATCHDOG_MS) {
          console.warn('[CoverFx] превью не финализировалось — сбрасываю флаг занятости');
          busy = false;
        } else {
          requestPlay(160);
          return;
        }
      }
      play();
    }, delay);
  }

  function scheduleNext() {
    if (!alive || !auto || !ready || document.hidden || !inView) return;
    timers.later(() => requestPlay(0), DWELL_MS);
  }

  /* ---------- действия ---------- */
  function select(id) {
    if (!alive || !isKnown(id) || id === current) {
      if (id === current) requestPlay(0);
      return;
    }
    current = id;
    savePref(id);
    shader.setEffect(id);
    paintSelection();
    console.log('[CoverFx] выбран переход:', id);
    requestPlay(60);
  }

  function pickRandom() {
    const pool = Object.keys(SHADER_EFFECTS).filter(k => k !== current);
    if (!pool.length) return;
    select(pool[Math.floor(Math.random() * pool.length)]);
  }

  function resetAll() {
    current = DEFAULT_EFFECT;
    savePref(DEFAULT_EFFECT);
    saveSpeed(1);
    shader.setEffect(DEFAULT_EFFECT);
    auto = !reduce.matches;
    autoRow.set(auto);
    paintSelection();
    requestPlay(60);
    toast(t('coverFx.resetDone'), 'info', 1800);
    console.log('[CoverFx] настройки перехода сброшены');
  }

  const onChips = e => {
    const b = e.target.closest('[data-fx]');
    if (b) select(b.dataset.fx);
  };
  const onReplay = () => requestPlay(0);
  chips.addEventListener('click', onChips);
  replayBtn.addEventListener('click', onReplay);

  /* ---------- видимость: не жжём GL за пределами экрана ---------- */
  try {
    if ('IntersectionObserver' in window) {
      io = new IntersectionObserver(entries => {
        const last = entries[entries.length - 1];
        const now = !!(last && last.isIntersecting);
        if (now === inView) return;
        inView = now;
        if (inView) requestPlay(220);
      }, { threshold: 0.25 });
      io.observe(stage);
    }
  } catch (e) { console.warn('[CoverFx] observer:', e && e.message); }

  const onVis = () => { if (!document.hidden) requestPlay(220); };
  document.addEventListener('visibilitychange', onVis);

  /* ---------- подготовка обложек ---------- */
  const loadImg = (img, url) => new Promise((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('imageLoad'));
    img.src = url;
    if (img.complete && img.naturalWidth > 0) resolve();
  });

  (async () => {
    try {
      const [a, b] = await Promise.all([demoCoverBlob('night'), demoCoverBlob('sunset')]);
      if (!alive) return;
      urlA = URL.createObjectURL(a);
      urlB = URL.createObjectURL(b);
      await Promise.all([loadImg(imgA, urlA), loadImg(imgB, urlB)]);
      if (!alive) return;
      imgA.style.opacity = '1';
      showA = true;
      ready = true;
      stage.classList.remove('is-loading');
      paintEngine();
      console.log('[CoverFx] превью готово, эффект:', current);
      requestPlay(420);
    } catch (e) {
      console.warn('[CoverFx] превью не подготовлено:', e && e.message);
      if (!alive) return;
      stage.classList.remove('is-loading');
      showNote(t('coverFx.fail'));
    }
  })();

  paintSelection();

  return {
    el: card.el,
    destroy() {
      if (!alive) return;
      alive = false;
      timers.clear();
      document.removeEventListener('visibilitychange', onVis);
      chips.removeEventListener('click', onChips);
      replayBtn.removeEventListener('click', onReplay);
      if (io) { try { io.disconnect(); } catch (_) { /* noop */ } io = null; }
      try { shader.destroy(); } catch (e) { console.warn('[CoverFx] shader destroy', e && e.message); }
      imgA.onload = null; imgA.onerror = null;
      imgB.onload = null; imgB.onerror = null;
      imgA.removeAttribute('src');
      imgB.removeAttribute('src');
      if (urlA) { try { URL.revokeObjectURL(urlA); } catch (_) { /* noop */ } urlA = null; }
      if (urlB) { try { URL.revokeObjectURL(urlB); } catch (_) { /* noop */ } urlB = null; }
      console.log('[CoverFx] карточка размонтирована, ресурсы освобождены');
    },
  };
}

export default { createCoverFxCard };