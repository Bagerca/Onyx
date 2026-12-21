// js/views/collections/cardMenus.js
/* ============================================================
ONYX · Меню карточек списка коллекций (альбом / исполнитель).
Выделено из listView.openMenu / openArtistMenu. Состав, порядок
и формулировки пунктов прежние; удаление альбома — тот же
confirm → remove → тост с «Отменить» (restore).
Состояние экрана сюда не течёт: после мутации зовётся onChanged()
(перерисовка сетки), после объединения — onMerged().
Контракт:
openAlbumCardMenu(col, { onChanged })
openArtistCardMenu(group, { onMerged })
============================================================ */
import router from '../../router.js';
import collectionService from '../../services/collectionService.js';
import { sheetMenu, confirmDialog, toast } from '../../components/modal.js';
import { openCollectionForm } from '../../components/collectionPicker.js';
import { t } from '../../utils/strings.js';
import { playCollectionTracks } from './shared.js';
import { openMergeDialog } from './mergeDialog.js';

export function openAlbumCardMenu(col, { onChanged = () => {} } = {}) {
  if (!col) return null;
  const cid = col.id;
  return sheetMenu({
    title: col.name,
    items: [
      { icon: 'play', label: t('collections.play'), onClick: () => playCollectionTracks(col) },
      { icon: 'edit', label: t('collections.edit'), onClick: () => openCollectionForm({ collection: col, onSaved: onChanged }) },
      { icon: 'chevronRight', label: t('collections.open'), onClick: () => router.navigate('/collections/' + cid) },
      {
        icon: 'trash', label: t('common.delete'), danger: true, onClick: async () => {
          const ok = await confirmDialog({
            title: t('collections.delete'),
            text: t('collections.deleteConfirm', { name: col.name }),
            confirmLabel: t('common.delete'),
            danger: true,
          });
          if (!ok) return;
          const removed = await collectionService.remove(cid);
          onChanged();
          toast(t('collections.deleted'), 'info', 6000, {
            label: t('toast.undo'),
            onClick: async () => { await collectionService.restore(removed); onChanged(); },
          });
        }
      }
    ]
  });
}

export function openArtistCardMenu(group, { onMerged = () => {} } = {}) {
  if (!group) return null;
  return sheetMenu({
    title: group.name,
    items: [
      { icon: 'play', label: t('collections.play'), onClick: () => playCollectionTracks(group) },
      { icon: 'shuffle', label: t('collections.shuffle'), onClick: () => playCollectionTracks(group, { shuffle: true }) },
      { icon: 'chevronRight', label: t('collections.open'), onClick: () => router.navigate('/artists/' + encodeURIComponent(group.key)) },
      {
        icon: 'merge',
        label: group.merged ? t('artists.mergeMore') : t('artists.mergeWith'),
        onClick: () => openMergeDialog(group, { onMerged }),
      },
    ]
  });
}

export default { openAlbumCardMenu, openArtistCardMenu };