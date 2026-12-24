// js/views/graph/palette.js
/* ============================================================
ONYX · ОСТРОВА СВЯЗЕЙ · ПАЛИТРА ИЗ ТОКЕНОВ ТЕМЫ.
Выделено из graphView.js: чтение CSS-переменных — отдельная
ответственность (как utils/accentPalette для акцента экрана).
Canvas не понимает var(--accent), ему нужны компоненты цвета.
Восемь оттенков выводятся из семантических токенов скина, поэтому
различимы и в тёмной, и в светлой теме и следуют за сменой скина.
============================================================ */
import { readCssVar } from '../../utils/loader.js';
import { parseColor, mix } from '../../utils/color.js';

export function readPalette() {
  const v = (name, fb) => parseColor(readCssVar(name, fb), null) || parseColor(fb);
  const accent = v('--accent', '#D6D6DC');
  const info = v('--info', '#4DA3FF');
  const success = v('--success', '#2EE59D');
  const warning = v('--warning', '#FFB020');
  const danger = v('--danger', '#FF4D5E');
  const neon = v('--accent-neon', '#E9E9EF');
  return {
    hues: [
      accent, info, success, warning, danger,
      mix(info, neon, 0.5), mix(success, info, 0.5), mix(warning, danger, 0.5),
    ],
    links: { author: accent, feat: info, album: warning },
    base: {
      bg: v('--bg', '#0A0A0B'),
      ink: v('--text-1', '#F4F4F5'),
      muted: v('--text-2', '#9B9BA3'),
      font: readCssVar('--font-body', 'Manrope, system-ui, sans-serif'),
    },
  };
}

export default { readPalette };