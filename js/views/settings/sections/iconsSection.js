// js/views/settings/sections/iconsSection.js
/* ============================================================
ONYX · Секция «Иконки»: строка-ссылка на инспектор реестра
(components/iconInspector.js) + подсказка. Значение строки —
текущее число иконок в реестре utils/icons.js.
============================================================ */
import { sectionCard, linkRow, hintText } from '../../../components/controls.js';
import { openIconInspector } from '../../../components/iconInspector.js';
import { icons } from '../../../utils/icons.js';
import { t, fmtNum } from '../../../utils/strings.js';
export function create() {
const card = sectionCard(t('settings.icons'), 'sparkle');
const open = linkRow({
name: t('settings.iconsOpen'),
desc: t('settings.iconsDesc'),
value: fmtNum(Object.keys(icons).length),
onClick: () => openIconInspector(),
});
card.add(open, hintText(t('settings.iconsHint')));
return { el: card.el, destroy() {} };
}