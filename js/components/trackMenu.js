// js/components/trackMenu.js
/* ============================================================
ONYX · Единое меню трека и модалка «Подробнее».
ИЗМЕНЕНО (новая модель очереди):
· «В очередь» больше НЕ клонирует папку — она добавляет трек в
  конец явной очереди, а на пустой очереди запускает его первым;
· playInQueue(tr, ids) сохранён по сигнатуре для экранов альбома
  и артиста: это запуск ВНУТРИ порядка экрана, поэтому после
  очереди воспроизведение продолжится именно из этого порядка.
source передаётся в плеер, чтобы автопродолжение знало контекст.

ИЗМЕНЕНО (СОСТАВ МЕНЮ): убраны три пункта — «Играть сейчас»,
«Открыть плеер» и «Играть следующим». Они дублировали то, что
уже делается прямым жестом, и растягивали шторку на весь экран:
· запуск — тап по строке списка (или обложке в плеере);
· переход в плеер — тап по хотбару;
· «следующим» — редкий сценарий, ради которого не стоит держать
  постоянный пункт в каждом меню.
Меню стало короче и читается за один взгляд: В очередь ·
В коллекцию · Редактировать теги · Обрезать аудио · Подробнее.
Фабрики trackActions НЕ удалены: это конструктор пунктов, из
него экраны альбома/артиста собирают свои extras (playInQueue),
а модалка «Подробнее» — кнопку запуска. Подпись запуска в этих
местах — общее «Играть» (common.play), чтобы формулировка
«Играть сейчас» не возвращалась в меню обходным путём.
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
  playNow: (tr, source) => ({ icon: 'play', label: t('menu.playNow'), onClick: () => player.playNow(tr.id, source) }),
  playNext: (tr, source) => ({ icon: 'next', label: t('menu.playNext'), onClick: () => player.playNext(tr.id, source) }),
  addToQueue: (tr, source) => ({ icon: 'queue', label: t('menu.addToQueue'), onClick: () => player.addToQueue(tr.id, source) }),
  addToCollection: tr => ({ icon: 'plus', label: t('collections.addTo'), onClick: () => openCollectionPicker([tr.id]) }),
  editTags: tr => ({ icon: 'tag', label: t('menu.editTags'), onClick: () => router.navigate('/editor/' + tr.id) }),
  trim: tr => ({ icon: 'scissors', label: t('menu.trim'), onClick: () => router.navigate('/trim/' + tr.id) }),
  details: tr => ({ icon: 'info', label: t('menu.details'), onClick: () => openTrackDetails(tr) }),
  /** Запуск трека ВНУТРИ порядка экрана (альбом/артист) + контекст. */
  playInQueue: (tr, ids) => ({
    icon: 'play',
    label: t('common.play'),
    onClick: () => player.playNow(tr.id, { kind: 'list', ids: ids || [tr.id] }),
  }),
};

/**
 * Каноническое меню трека. extras вставляются перед «Подробнее».
 * Состав: В очередь · В коллекцию · Теги · Обрезать · (extras) · Подробнее.
 */
export function openTrackMenu(track, { extras = null, source = null } = {}) {
  if (!track) return null;
  const base = [
    trackActions.addToQueue(track, source),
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
      { label: t('common.play'), kind: 'primary', onClick: close => { close(); player.playNow(track.id); } },
      { label: t('common.close'), kind: 'ghost' },
    ],
  });
}

// TODO: Future Enhancement — пакетное меню для выделенных треков.
export default { trackActions, openTrackMenu, openTrackDetails };