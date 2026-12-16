// js/components/trackMenu.js
/* ============================================================
ONYX · Единое меню трека и модалка «Подробнее».
Раньше список пунктов и разметка деталей жили внутри libraryView,
а коллекция собирала свои пункты с нуля — общие действия (играть,
в очередь, теги, обрезка) дублировались.
Теперь:
· trackActions — фабрики отдельных пунктов, их можно мешать с
  локальными (коллекция добавляет «Выше/Ниже/Убрать»);
· openTrackMenu(track, {extras}) — канонический порядок пунктов;
· openTrackDetails(track) — модалка с обложкой и сеткой полей.
Порядок и формулировки пунктов сохранены 1:1.
============================================================ */
import router from '../router.js';
import player from './player.js';
import tagService from '../services/tagService.js';
import { sheetMenu, openModal } from './modal.js';
import { openCollectionPicker } from './collectionPicker.js';
import { coverHtml } from './trackCard.js';
import { creditsText } from '../utils/credits.js';
import { esc, fmtTime, fmtBytes } from '../utils/helpers.js';
import { t } from '../utils/strings.js';

export const trackActions = {
  openPlayer: tr => ({ icon: 'play', label: t('menu.openPlayer'), onClick: () => router.navigate('/track/' + tr.id) }),
  playNext: tr => ({ icon: 'next', label: t('menu.playNext'), onClick: () => player.playNext(tr.id) }),
  addToQueue: tr => ({ icon: 'queue', label: t('menu.addToQueue'), onClick: () => player.addToQueue(tr.id) }),
  addToCollection: tr => ({ icon: 'plus', label: t('collections.addTo'), onClick: () => openCollectionPicker([tr.id]) }),
  editTags: tr => ({ icon: 'tag', label: t('menu.editTags'), onClick: () => router.navigate('/editor/' + tr.id) }),
  trim: tr => ({ icon: 'scissors', label: t('menu.trim'), onClick: () => router.navigate('/trim/' + tr.id) }),
  details: tr => ({ icon: 'info', label: t('menu.details'), onClick: () => openTrackDetails(tr) }),
  /** Играть внутри заданной очереди (деталь коллекции). */
  playInQueue: (tr, ids) => ({
    icon: 'play', label: t('common.play'),
    onClick: () => { player.setQueue(ids, tr.id); router.navigate('/track/' + tr.id); },
  }),
};

/** Каноническое меню трека. extras вставляются перед «Подробнее». */
export function openTrackMenu(track, { extras = null } = {}) {
  if (!track) return null;
  const base = [
    trackActions.openPlayer(track),
    trackActions.playNext(track),
    trackActions.addToQueue(track),
    trackActions.addToCollection(track),
    trackActions.editTags(track),
    trackActions.trim(track),
  ];
  const items = extras && extras.length
    ? [...base, ...extras, trackActions.details(track)]
    : [...base, trackActions.details(track)];
  return sheetMenu({ title: track.title, items });
}

export async function openTrackDetails(track) {
  if (!track) return null;
  const url = await tagService.ensureCover(track);
  const rows = [
    ['details.title', track.title], ['details.artist', creditsText(track)], ['details.album', track.album || '—'],
    ['details.year', track.year || '—'], ['details.genre', track.genre || '—'],
    ['details.duration', fmtTime(track.duration)], ['details.format', (track.ext || '').toUpperCase()],
    ['details.size', fmtBytes(track.size)], ['details.path', track.path],
  ];
  return openModal({
    title: t('menu.details'),
    body: `<div class="details">${coverHtml(track, url, 'details-cover')}<dl class="details-grid">${rows.map(([k, v]) => `<dt>${esc(t(k))}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div>`,
    actions: [
      { label: t('menu.editTags'), kind: 'ghost', onClick: close => { close(); router.navigate('/editor/' + track.id); } },
      { label: t('common.play'), kind: 'primary', onClick: close => { close(); player.setQueue([track.id], track.id); } },
      { label: t('common.close'), kind: 'ghost' },
    ],
  });
}

// TODO: Future Enhancement — пакетное меню для выделенных треков.
export default { trackActions, openTrackMenu, openTrackDetails };