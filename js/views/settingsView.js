/* ============================================================
ONYX · Настройки — тонкий оркестратор реестра секций.
Порядок и состав — в settings/sections.js; каждый раздел —
отдельный файл с контрактом { el, destroy }. Оркестратор про
содержимое секций ничего не знает: новая секция = один файл +
одна запись в реестре. Версия и сброс хранилища живут в секциях
(единственный источник правды, без дублирования).
============================================================ */
import { SECTIONS } from './settings/sections.js';

export function mount(outlet) {
  const view = document.createElement('section');
  view.className = 'view';
  const scroll = document.createElement('div');
  scroll.className = 'view-scroll';
  scroll.style.paddingTop = 'var(--space-3)';
  view.appendChild(scroll);

  const instances = [];
  for (const s of SECTIONS) {
    try {
      const inst = s.create();
      scroll.appendChild(inst.el);
      instances.push(inst);
    } catch (e) {
      console.error('[Settings] секция «' + s.id + '» не создана', e);
    }
  }
  outlet.appendChild(view);

  return () => {
    for (const inst of instances) {
      try { if (inst.destroy) inst.destroy(); } catch (e) { console.warn('[Settings] destroy', e); }
    }
  };
}