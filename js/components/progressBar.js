// js/components/progressBar.js
/* ============================================================
ONYX · Единый прогресс + деривация состояния сканирования.
· scanProgress(scan) — один источник {active, ratio, pct, …};
· createProgressBar(el, {mode}) — запись с квантованием и
  отсечкой повторов (не пишем DOM, если значение не изменилось).
mode='transform' (композитор) — scanline, триммер, редактор;
mode='width' — легаси .scan-bar i в баннере библиотеки.
НОВОЕ: ФАЗА ОБХОДА ПАПКИ И НЕОПРЕДЕЛЁННЫЙ ПРОГРЕСС.
На телефоне обход SAF занимает десятки секунд, и всё это время
total неизвестен — показывать «0/0» и пустую полосу нельзя, это
читается как зависание. Добавлена фаза 'walking':
· scanProgress возвращает walking/indeterminate/found — счётчик
  найденного растёт, хотя общий объём ещё не известен;
· setIndeterminate(on) вешает класс .is-indeterminate, полоса
  начинает жить CSS-анимацией (бегущий сегмент), а set() в этом
  режиме НЕ пишет transform/width — иначе инлайн-стиль перебил бы
  анимацию и полоса снова замерла бы на нуле;
· выход из режима снимает класс и сбрасывает мемо, чтобы следующий
  set() гарантированно записал актуальное значение.
Классы и режимы прежние — CSS приложения только дополнен.
============================================================ */
import { clamp } from '../utils/helpers.js';

const ACTIVE_STATUS = ['walking', 'scanning', 'reading'];

/** Единая деривация прогресса сканирования. */
export function scanProgress(scan) {
  const s = scan || {};
  const status = s.status || 'idle';
  const total = s.total || 0;
  const done = s.done || 0;
  const found = s.found || 0;
  const active = ACTIVE_STATUS.includes(status);
  const walking = status === 'walking';
  /* Обход: объём ещё не известен — полоса неопределённая. */
  const indeterminate = walking && !total;
  const ratio = active && total ? clamp(done / total, 0, 1) : 0;
  return { active, walking, indeterminate, status, total, done, found, ratio, pct: Math.round(ratio * 100) };
}

export function createProgressBar(el, { mode = 'transform' } = {}) {
  let last = -1;
  let lastInd = null;
  const api = {
    set(ratio) {
      if (!el || lastInd) return;   // в неопределённом режиме рулит CSS
      const q = Math.round(clamp(Number(ratio) || 0, 0, 1) * 1000) / 1000;
      if (q === last) return;
      last = q;
      if (mode === 'width') el.style.width = (q * 100) + '%';
      else el.style.transform = 'scaleX(' + q + ')';
    },
    /** Бегущий сегмент вместо доли: объём работы ещё не известен. */
    setIndeterminate(on) {
      if (!el) return;
      const v = !!on;
      if (v === lastInd) return;
      lastInd = v;
      el.classList.toggle('is-indeterminate', v);
      if (v) {
        /* Инлайн-трансформ/ширина перебили бы keyframes. */
        el.style.removeProperty('transform');
        if (mode === 'width') el.style.removeProperty('width');
      } else {
        last = -1;   // следующий set() обязан записать значение
      }
    },
    reset() { last = -1; api.setIndeterminate(false); api.set(0); },
    destroy() { last = -1; lastInd = null; },
  };
  return api;
}

// TODO: Future Enhancement — общий indeterminate-режим для FFmpeg без progress.
export default { createProgressBar, scanProgress };