// js/views/settings/sections/appearanceSection.js
/* ============================================================
ONYX · Секция «Оформление и язык» — ОРКЕСТРАТОР.
Плотность, тема, режим, язык. Язык объединён с оформлением —
это всё «интерфейс».
ИЗМЕНЕНО (декомпозиция): карточка «Цвета треков» (счётчик,
массовый подбор, локальный баннер прогресса, отмена, подписки
на library/onyx:trackcolor) переехала в appearance/colorsCard.js.
Здесь остались только контролы оформления и их подписка.

ИЗМЕНЕНО (ПЕРЕХОД ОБЛОЖКИ): добавлена карточка «Переход обложки»
(appearance/coverFxCard.js) — выбор шейдера смены обложки с живым
превью, темпом и автопоказом. Секция про него ничего не знает:
монтирует и уничтожает по общему контракту { el, destroy }.
Порядок карточек: оформление → переход обложки → цвета треков.

ПОВЕДЕНИЕ НЕ МЕНЯЛОСЬ:
· список тем приходит из themes.js (порядок массива), первой
  стоит основная — Onyx Adaptive;
· выбор пользователя помечается settings.themeChosen: он
  выключает миграцию прежнего дефолта (правило живёт в
  инлайн-бутстрапе index.html), поэтому явно выбранная зелёная
  больше никогда не подменяется адаптивной при следующем запуске;
· applyTheme сразу перекрашивает и знак вкладки (utils/brandIcon);
· selectRow (тема/язык) — стилизованное меню поверх dropdown.js и
  ОБЯЗАТЕЛЬНО destroy() в cleanup, иначе реестр течёт между
  монтажами;
· возврат — DocumentFragment с карточками (паттерн
  playbackSection), контракт секции { el, destroy } прежний.
ИЗМЕНЕНО (партия U2): подписка на settings получила селектор
[density, mode, theme, language] — тики громкости и прочие
несвязанные изменения settings больше не дёргают сеттеры контролов.
============================================================ */
import store from '../../../store.js';
import { THEMES, DENSITIES, applyTheme, applyDensity } from '../../../themes.js';
import { sectionCard, segmentedRow, selectRow } from '../../../components/controls.js';
import { t, setLocale, localeList } from '../../../utils/strings.js';
import { toast } from '../../../components/modal.js';
import { createColorsCard } from './appearance/colorsCard.js';
import { createCoverFxCard } from './appearance/coverFxCard.js';

const DENSITY_ICON = { auto: 'system', comfortable: 'grid', compact: 'queue' };
const MODE_ICON = { dark: 'moon', light: 'sun', system: 'system' };

export function create() {
  const s = () => store.get().settings;

  /* ---------- Карточка «Оформление и язык» ---------- */
  const card = sectionCard(t('settings.appearance'), 'palette');

  const density = segmentedRow({
    name: t('settings.density'),
    desc: t('settings.densityDesc'),
    options: DENSITIES.map(d => ({ value: d, label: t('density.' + d), icon: DENSITY_ICON[d] })),
    value: s().density,
    onChange: v => { store.setSettings({ density: v }); applyDensity(v); toast(t('density.' + v), 'info', 1400); }
  });

  const theme = selectRow({
    name: t('settings.theme'),
    options: THEMES.map(th => ({ value: th.id, label: t(th.nameKey) })),
    value: s().theme,
    /* themeChosen: явный выбор — миграция дефолта больше не трогает тему. */
    onChange: v => {
      store.setSettings({ theme: v, themeChosen: true });
      applyTheme(v, s().mode);
      console.log('[Settings] тема выбрана явно:', v);
    }
  });

  const mode = segmentedRow({
    name: t('settings.mode'),
    options: ['dark', 'light', 'system'].map(m => ({ value: m, label: t('theme.' + m), icon: MODE_ICON[m] })),
    value: s().mode,
    onChange: v => { store.setSettings({ mode: v }); applyTheme(s().theme, v); }
  });

  const language = selectRow({
    name: t('settings.language'),
    desc: t('settings.languageDesc'),
    options: localeList().map(l => ({ value: l.id, label: t(l.nameKey) })),
    value: s().language,
    onChange: v => { store.setSettings({ language: v }); setLocale(v); }
  });

  card.add(density, theme, mode, language);

  /* ---------- Карточка «Переход обложки» (отдельный модуль) ---------- */
  const coverFx = createCoverFxCard();

  /* ---------- Карточка «Цвета треков» (отдельный модуль) ---------- */
  const colors = createColorsCard();

  const unSettings = store.subscribe(['settings'], () => {
    density.set(s().density);
    mode.set(s().mode);
    theme.set(s().theme);
    language.set(s().language);
  }, st => [st.settings.density, st.settings.mode, st.settings.theme, st.settings.language]);

  return {
    el: (() => {
      const wrap = document.createDocumentFragment();
      wrap.appendChild(card.el);
      wrap.appendChild(coverFx.el);
      wrap.appendChild(colors.el);
      return wrap;
    })(),
    destroy() {
      unSettings();
      /* Стилизованные select держат инстансы dropdown — обязательный destroy. */
      theme.destroy();
      language.destroy();
      coverFx.destroy();   // GL, таймеры, наблюдатели, objectURL
      colors.destroy();
      console.log('[Settings] секция оформления размонтирована');
    },
  };
}