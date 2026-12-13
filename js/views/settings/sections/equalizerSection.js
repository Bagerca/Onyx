/* ============================================================
ONYX · Секция «Эквалайзер» в настройках: быстрый тумблер +
строка-ссылка на полный экран (#/equalizer) с текущим пресетом.
Состояние — из Store (slice equalizer), команды — в equalizerService.
============================================================ */
import store from '../../../store.js';
import router from '../../../router.js';
import eq from '../../../services/equalizerService.js';
import { sectionCard, toggleRow, linkRow } from '../../../components/controls.js';
import { t } from '../../../utils/strings.js';

export function create() {
  const s = () => store.get().equalizer;
  const card = sectionCard(t('eq.title'));

  const enable = toggleRow({
    name: t('eq.enable'),
    desc: t('eq.enableDesc'),
    value: s().enabled,
    onChange: v => eq.setEnabled(v)
  });

  const open = linkRow({
    name: t('eq.bands'),
    desc: t('eq.hint'),
    value: t('eq.preset.' + (s().preset || 'flat')),
    onClick: () => router.navigate('/equalizer')
  });

  card.add(enable, open);

  const un = store.subscribe(['equalizer'], () => {
    enable.set(s().enabled);
    open.set(t('eq.preset.' + (s().preset || 'flat')));
  });

  return { el: card.el, destroy: un };
}