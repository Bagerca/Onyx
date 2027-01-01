// js/views/settingsView.js
/* ============================================================
ONYX · Настройки — тонкий оркестратор реестра секций.
Порядок и состав — в settings/sections.js; каждый раздел —
отдельный файл с контрактом { el, destroy }. Оркестратор про
содержимое секций ничего не знает: новая секция = один файл +
одна запись в реестре. Версия и сброс хранилища живут в секциях
(единственный источник правды, без дублирования).
ИЗМЕНЕНО: шапка экрана (заголовок «Настройки» + подзаголовок)
УДАЛЕНА — экран начинается сразу с карточек секций. Верхний
воздух, который раньше давала шапка, теперь принадлежит
скролл-контейнеру (.settings-view .view-scroll в settings.css) —
двойного источника отступа нет, первая карточка не прилипает
к safe-area. Имя экрана остаётся в document.title (роутер)
и в aria-label секции — доступность не потеряна.
============================================================ */
import { SECTIONS } from './settings/sections.js';
import { t } from '../utils/strings.js';

export function mount(outlet) {
  const view = document.createElement('section');
  view.className = 'view settings-view';
  view.setAttribute('aria-label', t('settings.title'));

  const scroll = document.createElement('div');
  scroll.className = 'view-scroll';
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
  console.log('[Settings] экран открыт без шапки, секций:', instances.length);

  return () => {
    for (const inst of instances) {
      try { if (inst.destroy) inst.destroy(); } catch (e) { console.warn('[Settings] destroy', e); }
    }
  };
}