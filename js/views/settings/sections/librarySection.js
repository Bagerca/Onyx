/* ============================================================
ONYX · Секция «Библиотека»: источник, скан, строка здоровья.
ОПТИМИЗАЦИЯ: debounce 300 мс + пересчёт только при изменении
массива треков (issuesCount больше не гоняется на каждый батч).
============================================================ */
import store from '../../../store.js';
import router from '../../../router.js';
import fileService from '../../../services/fileService.js';
import { sectionCard, infoRow, actionsRow, linkRow } from '../../../components/controls.js';
import { issuesCount } from '../../../utils/trackHealth.js';
import { debounce } from '../../../utils/helpers.js';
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

  let lastTracks = null, lastSource = null;
  function refresh() {
    const { tracks, source: src } = lib();
    if (src !== lastSource) {
      lastSource = src;
      source.setDesc(src ? src.name : t('settings.noSource'));
    }
    if (tracks === lastTracks) return;
    lastTracks = tracks;
    source.set(`${fmtNum(tracks.length)} ${plural('tracks', tracks.length)}`);
    const bad = issuesCount(tracks);
    health.set(bad ? t('health.pill', { n: bad }) : t('health.pillOk'));
    health.valueEl.classList.toggle('is-ok', !bad);
  }
  const refreshDebounced = debounce(refresh, 300);

  refresh();
  const un = store.subscribe(['library'], refreshDebounced, s => [s.library.tracks, s.library.source]);
  return { el: card.el, destroy: un };
}