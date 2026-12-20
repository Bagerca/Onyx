// js/views/settings/sections/equalizerSection.js
/* ============================================================
ONYX · Секция «Эквалайзер» в настройках: строка-ссылка на
полный экран (#/equalizer) с текущим пресетом.
ИЗМЕНЕНО (дедуп): быстрый тумблер включения УБРАН — единственный
источник включения/спектра/пульса живёт на equalizerView.
Здесь только навигация + текущий пресет, без дублирования.
============================================================ */
import store from '../../../store.js';
import router from '../../../router.js';
import { sectionCard, linkRow } from '../../../components/controls.js';
import { t } from '../../../utils/strings.js';
export function create() {
const s = () => store.get().equalizer;
const card = sectionCard(t('eq.title'), 'wave');
const open = linkRow({
name: t('eq.bands'),
desc: t('eq.hint'),
value: t('eq.preset.' + (s().preset || 'flat')),
onClick: () => router.navigate('/equalizer')
});
card.add(open);
const un = store.subscribe(['equalizer'], () => {
open.set(t('eq.preset.' + (s().preset || 'flat')));
});
return { el: card.el, destroy: un };
}