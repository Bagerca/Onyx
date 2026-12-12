/* ============================================================
ONYX · Секция «Библиотека»: источник, скан, строка здоровья
треков (объединяет бывшие две карточки). Счётчик проблем —
из общего utils/trackHealth.js, синхронен с экраном /health.
============================================================ */
import store from '../../../store.js';
import router from '../../../router.js';
import fileService from '../../../services/fileService.js';
import { sectionCard, infoRow, actionsRow, linkRow } from '../../../components/controls.js';
import { issuesCount } from '../../../utils/trackHealth.js';
import { t, fmtNum, plural } from '../../../utils/strings.js';

export function create() {
  const lib = () => store.get().library;
  const card = sectionCard(t('settings.library'));

  const source = infoRow({
    name: t('settings.source'),
    desc: lib().source ? lib().source.name : t('settings.noSource'),
    value: '…'
  });
  const actions = actionsRow([
    { icon: 'folderPlus', label: t('settings.pickFolder'), kind: 'primary', onClick: () => fileService.pickAndScan() },
    { icon: 'refresh', label: t('settings.rescan'), onClick: () => fileService.rescan() }
  ]);
  const health = linkRow({
    name: t('settings.tracksHealth'),
    desc: t('settings.tracksHealthDesc'),
    value: '…',
    valueClass: 'health-pill',
    onClick: () => router.navigate('/health')
  });
  card.add(source, actions, health);

  function refresh() {
    const { tracks, source: src } = lib();
    source.setDesc(src ? src.name : t('settings.noSource'));
    source.set(`${fmtNum(tracks.length)} ${plural('tracks', tracks.length)}`);
    const bad = issuesCount(tracks);
    health.set(bad ? t('health.pill', { n: bad }) : t('health.pillOk'));
    health.valueEl.classList.toggle('is-ok', !bad);
  }
  refresh();
  const un = store.subscribe(['library'], refresh);
  return { el: card.el, destroy: un };
}