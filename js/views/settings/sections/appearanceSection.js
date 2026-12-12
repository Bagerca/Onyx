/* ============================================================
ONYX · Секция «Оформление и язык»: плотность, тема, режим,
язык. Язык объединён с оформлением — это всё «интерфейс».
============================================================ */
import store from '../../../store.js';
import { THEMES, DENSITIES, applyTheme, applyDensity } from '../../../themes.js';
import { sectionCard, segmentedRow, selectRow } from '../../../components/controls.js';
import { t, setLocale, localeList } from '../../../utils/strings.js';
import { toast } from '../../../components/modal.js';

const DENSITY_ICON = { auto: 'system', comfortable: 'grid', compact: 'queue' };
const MODE_ICON = { dark: 'moon', light: 'sun', system: 'system' };

export function create() {
  const s = () => store.get().settings;
  const card = sectionCard(t('settings.appearance'));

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
    onChange: v => { store.setSettings({ theme: v }); applyTheme(v, s().mode); }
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

  const un = store.subscribe(['settings'], () => {
    density.set(s().density);
    mode.set(s().mode);
    theme.set(s().theme);
    language.set(s().language);
  });
  return { el: card.el, destroy: un };
}