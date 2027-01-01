// js/components/trackMenu.js
/* ============================================================
ONYX · ЕДИНОЕ меню трека — один билдер на все экраны.
БЫЛО: три разных состава. Библиотека собирала каноническое меню
(В очередь · В коллекцию · Теги · Обрезать · Подробнее), альбом
строил свой sheetMenu с нуля (Играть · Выше · Ниже · Убрать),
профиль подмешивал extras к каноническому (Играть · Выше · Ниже).
Правило «что показывать» жило в трёх местах и разъезжалось.
СТАЛО: openTrackMenu — ЕДИНСТВЕННЫЙ владелец состава. Базовые
пункты одинаковы везде, различия экранов — ДЕКЛАРАТИВНЫЕ
модификаторы:
· source  — дескриптор источника для «В очередь» (продолжение
  знает контекст);
· reorder — { index, count, onMove(index, dir) }: пункты
  «Выше»/«Ниже»; на краях списка они НЕ исчезают, а гаснут
  (disabled у sheetMenu) — высота меню стабильна;
· remove  — { label?, onRemove(track) }: danger-пункт удаления
  («Убрать из коллекции» в альбоме);
· extras  — аддитивные пункты перед «Подробнее» (совместимость).
ИЗМЕНЕНО (ВОЗВРАТ «В КОЛЛЕКЦИЮ»): пункт добавления в коллекцию
возвращён в БАЗУ меню по запросу — без него трек можно было
положить в альбом только обходными путями. Он стоит сразу за
«В очередь» и открывает общий openCollectionPicker (список
коллекций + «Создать новую…»); шторка меню к этому моменту уже
закрыта (sheetMenu зовёт onClick после close), стека диалогов нет.
«Играть», «Редактировать теги» и «Обрезать аудио» в меню НЕ
возвращены: запуск — тап по строке, редактор и триммер — с экрана
плеера (чипы «Теги»/«Обрезать») и из модалки «Подробнее». Итог:
· библиотека: В очередь · В коллекцию · Подробнее;
· альбом:     В очередь · В коллекцию · Выше · Ниже · Убрать из коллекции · Подробнее;
· профиль:    В очередь · В коллекцию · Выше · Ниже · Подробнее.
Фабрики trackActions сохранены (конструктор пунктов для экранов
и модалок) + moveUp/moveDown/removeFromCollection.
Модалка «Подробнее» не менялась: её действия — отдельная
поверхность, а не строка меню.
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
  /* --- модификаторы порядка и удаления (единый источник) --- */
  moveUp: (index, onMove) => ({
    icon: 'arrowUp',
    label: t('collections.moveUp'),
    disabled: index <= 0,
    onClick: () => onMove(index, -1),
  }),
  moveDown: (index, count, onMove) => ({
    icon: 'arrowDown',
    label: t('collections.moveDown'),
    disabled: index >= count - 1,
    onClick: () => onMove(index, 1),
  }),
  removeFromCollection: (tr, onRemove, label = null) => ({
    icon: 'trash',
    label: label || t('collections.removeTrack'),
    danger: true,
    onClick: () => onRemove(tr),
  }),
};

/**
 * Каноническое меню трека — ЕДИНЫЙ билдер composition.
 * База: В очередь · В коллекцию · Подробнее. Модификаторы экранов:
 * reorder {index,count,onMove} → Выше/Ниже (гаснут на краях),
 * remove {label?,onRemove} → danger-удаление, extras → аддитивно.
 */
export function openTrackMenu(track, { source = null, reorder = null, remove = null, extras = null } = {}) {
  if (!track) return null;
  const items = [
    trackActions.addToQueue(track, source),
    trackActions.addToCollection(track),
  ];
  if (reorder && typeof reorder.onMove === 'function') {
    const index = Math.max(0, Number(reorder.index) || 0);
    const count = Math.max(0, Number(reorder.count) || 0);
    items.push(trackActions.moveUp(index, reorder.onMove));
    items.push(trackActions.moveDown(index, count, reorder.onMove));
  }
  if (remove && typeof remove.onRemove === 'function') {
    items.push(trackActions.removeFromCollection(track, remove.onRemove, remove.label));
  }
  if (extras && extras.length) items.push(...extras.filter(Boolean));
  items.push(trackActions.details(track));
  console.log('[TrackMenu] меню:', track.name, '· пунктов', items.length,
    reorder ? '· порядок' : '', remove ? '· удаление' : '');
  return sheetMenu({ title: track.title || track.name, items });
}

export async function openTrackDetails(track) {
  if (!track) return null;
  let url = null;
  try { url = await tagService.ensureCover(track); }
  catch (e) { console.warn('[TrackMenu] обложка «Подробнее»:', track.name, e && e.message); }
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
// TODO: Future Enhancement — пакетное меню для выделенных треков
// поверх того же билдера (модификаторы bulk-действий).
export default { trackActions, openTrackMenu, openTrackDetails };