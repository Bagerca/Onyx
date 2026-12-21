// js/views/player/dom.js
/* ============================================================
ONYX · Каркас экрана «Сейчас играет» — ТОНКИЙ ФАСАД.
ИЗМЕНЕНО (рефакторинг, партия C · шов 5): файл держал загрузку
стилей, разметку обоих состояний, портал и замер таб-бара.
Теперь здесь только реэкспорты прежнего контракта + портал.
Карта подмодулей (js/views/player/):
criticalCss.js     CSS_FILES + инжект 'onyx-pv-critical' + добор
                   листов (порядок = каскад index.html)
screenTemplate.js  buildScreen / buildEmpty (классы и data-* 1:1;
                   ensureStyles зовётся ПЕРВОЙ строкой билдера)
bottomInset.js     bindBottomInset (замер таб-бара → --pv-bottom)
КОНТРАКТ НЕ ИЗМЕНИЛСЯ: те же четыре именованных экспорта
(buildScreen, buildEmpty, mountPortal, bindBottomInset);
default-экспорта не было и нет. Потребитель views/playerView.js
не правится.
ИНВАРИАНТЫ:
· критикал вставляется ДО листов плеера и ДО создания DOM —
  иначе первый кадр раздувает иконки (фикс сохранён в
  criticalCss.js и порядке вызова в screenTemplate.js);
· ensureStyles идемпотентен: существующие листы не переподключает;
· портал в <body> обязателен: .pv-root — fixed-оверлей вне outlet,
  cleanup снимает узел;
· bindBottomInset возвращает отписку — она обязана вызываться
  в cleanup вьюхи (слушатели resize/route/density + observer).
============================================================ */
import { buildScreen, buildEmpty } from './screenTemplate.js';
import { bindBottomInset } from './bottomInset.js';

/* Публичный контракт прежний: разметка и инсет — реэкспорт 1:1. */
export { buildScreen, buildEmpty, bindBottomInset };

/** Портал в <body>: .pv-root живёт вне outlet (fixed-оверлей). */
export function mountPortal(el) {
  document.body.appendChild(el);
  return () => { try { el.remove(); } catch { /* noop */ } };
}

console.log('[PlayerScreen] фасад dom собран: criticalCss/screenTemplate/bottomInset');

// TODO: Future Enhancement — слот под визуализатор и варианты
// компоновки сцены подключаются в screenTemplate.js; фасад и
// потребитель не меняются.