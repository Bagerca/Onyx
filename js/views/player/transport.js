// js/views/player/transport.js
/* ============================================================
ONYX · Транспорт и громкость — v3.1.
ВИЗУАЛ: play — акцентный круг, prev/next — круги на подложке,
shuffle/repeat — ghost-кнопки с точкой-индикатором активности,
repeat-one — бейдж «1». Иконки меняются только при реальном
переключении; подписка с селектором, на тик позиции — ноль
DOM-записей. Press-feedback — transform в CSS.
КОНТУРНЫЙ ПУЛЬС: refs.eq.classList.toggle('is-paused') убран —
паузой индикатора владеет сам components/coverPulse.js
(подписка на Store), транспорт про него не знает.
ИЗМЕНЕНО (v3.1): ЧЕТЫРЕ СОСТОЯНИЯ ГРОМКОСТИ вместо трёх.
Добавлена иконка volumeVeryLow (динамик без волн) — самый тихий
диапазон. Правило по-прежнему одно и живёт в ОДНОМ месте
(paintVolIcon), пороги заданы константами:
· mute ИЛИ 0%   → mute           (в CSS краснеет через --danger);
· 1–25%         → volumeVeryLow  (динамик без волн);
· 26–50%        → volumeLow      (динамик с одной волной);
· 51–100%       → volume         (динамик с двумя волнами).
Границы считаются по ТОМУ ЖЕ округлённому проценту, что уходит
в ридаут [data-vol-pct] и в --pv-v: иконка и число на экране не
могут разойтись (25% — конус, 26% — одна волна, 50% — одна
волна, 51% — две). Приоритет флага muted над уровнем сохранён.
innerHTML пишется ТОЛЬКО при смене имени иконки: перетаскивание
ползунка даёт десятки событий в секунду, перепарсивать SVG на
каждое нельзя — за полный проход 0→100 не больше четырёх записей.
Хелпер зовётся и из paint(), и из onVol() — иконка переключается
СРАЗУ под пальцем, как процент и --pv-v, а правило порогов не
дублируется. Семантика mute в onVol повторяет player.setVolume:
сдвиг выше нуля снимает mute, ноль сохраняет прежний флаг.
Блок lastMuted владеет только aria-pressed (цвет — забота CSS).
ДИАГНОСТИКА: если имени нет в реестре utils/icons.js (забыли
npm run icons:build), icon() молча подставит info — поэтому один
раз на имя пишем предупреждение в консоль.
============================================================ */
import store from '../../store.js';
import { icon, icons } from '../../utils/icons.js';
import { t } from '../../utils/strings.js';
import * as cmd from './adapter.js';

const REPEAT_LABEL = { off: 'Повтор выключен', all: 'Повтор очереди', one: 'Повтор трека' };

/* Пороги иконки громкости (в процентах, включительно). */
const VOL_VERY_LOW_MAX = 25;   // 1…25  → volumeVeryLow
const VOL_LOW_MAX = 50;        // 26…50 → volumeLow, 51…100 → volume

export function createTransport(refs) {
  let lastPlaying = null, lastMuted = null, lastVol = -1, lastShuffle = null, lastRepeat = null;
  let lastVolIcon = '';
  let volRaf = 0, volPending = null;
  const warnedIcons = new Set();   // одноразовое предупреждение на имя иконки

  /* Единственный владелец правила «уровень → иконка».
     Запись в DOM только при смене имени — без перепарса SVG на кадр. */
  function paintVolIcon(muted, pct) {
    let name;
    if (muted || pct <= 0) name = 'mute';
    else if (pct <= VOL_VERY_LOW_MAX) name = 'volumeVeryLow';
    else if (pct <= VOL_LOW_MAX) name = 'volumeLow';
    else name = 'volume';

    if (name === lastVolIcon) return;
    lastVolIcon = name;

    /* Нет ключа в реестре → icon() подставит info. Говорим об этом вслух. */
    if (!icons[name] && !warnedIcons.has(name)) {
      warnedIcons.add(name);
      console.warn('[PlayerScreen] иконки нет в реестре utils/icons.js:', name,
        '— выполните npm run icons:build и закоммитьте js/utils/icons.js');
    }

    refs.mute.innerHTML = icon(name);
  }

  function paint() {
    const p = store.get().player;

    const playing = !!p.playing;
    if (playing !== lastPlaying) {
      lastPlaying = playing;
      refs.play.innerHTML = icon(playing ? 'pause' : 'play');
      refs.play.dataset.state = playing ? 'pause' : 'play';
      refs.play.setAttribute('aria-label', playing ? 'Пауза' : 'Воспроизвести');
      refs.root.classList.toggle('is-playing', playing);
    }

    const sh = !!p.shuffle;
    if (sh !== lastShuffle) {
      lastShuffle = sh;
      refs.shuffle.classList.toggle('is-on', sh);
      refs.shuffle.setAttribute('aria-pressed', String(sh));
      refs.shuffle.setAttribute('aria-label', sh ? t('player.shuffle.on') : t('player.shuffle.off'));
    }

    const rep = p.repeat === true ? 'all' : (p.repeat || 'off');
    if (rep !== lastRepeat) {
      lastRepeat = rep;
      const on = rep !== 'off';
      refs.repeat.classList.toggle('is-on', on);
      refs.repeat.setAttribute('aria-pressed', String(on));
      refs.repeat.setAttribute('aria-label', REPEAT_LABEL[rep] || REPEAT_LABEL.off);
      refs.repeatOne.hidden = rep !== 'one';
    }

    const muted = !!p.muted;
    if (muted !== lastMuted) {
      lastMuted = muted;
      refs.mute.setAttribute('aria-pressed', String(muted));
    }

    const pct = Math.round((muted ? 0 : (p.volume ?? 0.5)) * 100);
    paintVolIcon(muted, pct);

    if (pct !== lastVol) {
      lastVol = pct;
      refs.vol.value = String(pct);
      refs.volWrap.style.setProperty('--pv-v', (pct / 100).toFixed(3));
      refs.volPct.textContent = pct + '%';
    }
  }

  /* - Клики - */
  const onPlay = () => cmd.toggle();
  const onPrev = () => cmd.prev();
  const onNext = () => cmd.next();
  const onShuffle = () => cmd.toggleShuffle();
  const onRepeat = () => cmd.cycleRepeat();
  const onMute = () => cmd.toggleMute();

  refs.play.addEventListener('click', onPlay);
  refs.prev.addEventListener('click', onPrev);
  refs.next.addEventListener('click', onNext);
  refs.shuffle.addEventListener('click', onShuffle);
  refs.repeat.addEventListener('click', onRepeat);
  refs.mute.addEventListener('click', onMute);

  /* Громкость: rAF-троттлинг, чтобы не спамить нативный мост.
     Иконка/процент/полоса обновляются сразу, мост — раз в кадр. */
  const onVol = () => {
    volPending = Number(refs.vol.value) / 100;
    const pct = Math.round(volPending * 100);
    refs.volWrap.style.setProperty('--pv-v', String(volPending));
    refs.volPct.textContent = pct + '%';

    /* Та же семантика, что у player.setVolume: сдвиг выше нуля
       снимает mute, ноль оставляет прежний флаг. */
    const muted = volPending === 0 ? !!store.get().player.muted : false;
    paintVolIcon(muted, pct);

    if (!volRaf) {
      volRaf = requestAnimationFrame(() => {
        volRaf = 0;
        if (volPending == null) return;
        try { cmd.setVolume(volPending); }
        catch (e) { console.warn('[PlayerScreen] volume', e && e.message); }
        volPending = null;
      });
    }
  };
  refs.vol.addEventListener('input', onVol);

  const un = store.subscribe(['player'], paint,
    s => [s.player.playing, s.player.shuffle, s.player.repeat, s.player.muted, s.player.volume]);

  paint();
  console.log('[PlayerScreen] транспорт v3.1 инициализирован (громкость: mute / veryLow 1–25 / low 26–50 / full 51–100)');

  /* TODO: Future Enhancement — long-press на prev/next = быстрая
     перемотка ±10с с тактильной отдачей (Capacitor Haptics). */
  return {
    destroy() {
      un();
      if (volRaf) cancelAnimationFrame(volRaf);
      refs.play.removeEventListener('click', onPlay);
      refs.prev.removeEventListener('click', onPrev);
      refs.next.removeEventListener('click', onNext);
      refs.shuffle.removeEventListener('click', onShuffle);
      refs.repeat.removeEventListener('click', onRepeat);
      refs.mute.removeEventListener('click', onMute);
      refs.vol.removeEventListener('input', onVol);
    }
  };
}

export default { createTransport };