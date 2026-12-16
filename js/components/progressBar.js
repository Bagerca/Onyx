// js/components/progressBar.js
/* ============================================================
ONYX · Единый прогресс + деривация состояния сканирования.
Раньше одно и то же считалось в четырёх местах: app.wireScanline,
libraryView.updateBanner, trimmerView.setProgress, editorView.
setProgress — и статус ['scanning','reading'] проверялся дважды.
Теперь:
· scanProgress(scan) — один источник {active, ratio, pct, …};
· createProgressBar(el, {mode}) — запись с квантованием и
  отсечкой повторов (не пишем DOM, если значение не изменилось).
mode='transform' (композитор, нужен CSS transform-origin) —
scanline, триммер, редактор; mode='width' — легаси .scan-bar i
в баннере библиотеки, чтобы не менять CSS приложения.
============================================================ */
import { clamp } from '../utils/helpers.js';

const ACTIVE_STATUS = ['scanning', 'reading'];

/** Единая деривация прогресса сканирования. */
export function scanProgress(scan) {
  const s = scan || {};
  const status = s.status || 'idle';
  const total = s.total || 0;
  const done = s.done || 0;
  const active = ACTIVE_STATUS.includes(status);
  const ratio = active && total ? clamp(done / total, 0, 1) : 0;
  return { active, status, total, done, ratio, pct: Math.round(ratio * 100) };
}

export function createProgressBar(el, { mode = 'transform' } = {}) {
  let last = -1;
  const api = {
    set(ratio) {
      if (!el) return;
      const q = Math.round(clamp(Number(ratio) || 0, 0, 1) * 1000) / 1000;
      if (q === last) return;
      last = q;
      if (mode === 'width') el.style.width = (q * 100) + '%';
      else el.style.transform = 'scaleX(' + q + ')';
    },
    reset() { last = -1; api.set(0); },
    destroy() { last = -1; },
  };
  return api;
}

// TODO: Future Enhancement — indeterminate-режим (бесконечная полоса) для FFmpeg без progress.
export default { createProgressBar, scanProgress };