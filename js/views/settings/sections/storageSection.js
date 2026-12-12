/* ============================================================
ONYX · Секция «Хранилище»: статистика IndexedDB, очистка кэша
обложек, полный сброс библиотеки (включая profiles и loudness).
Аудиофайлы на диске никогда не затрагиваются.
============================================================ */
import store from '../../../store.js';
import db from '../../../utils/db.js';
import player from '../../../components/player.js';
import tagService from '../../../services/tagService.js';
import normalization from '../../../services/normalizationService.js';
import { sectionCard, infoRow, actionsRow } from '../../../components/controls.js';
import { t, fmtNum } from '../../../utils/strings.js';
import { toast, confirmDialog } from '../../../components/modal.js';

export function create() {
  const card = sectionCard(t('settings.storage'));
  const tracks = infoRow({ name: t('settings.tracks') });
  const covers = infoRow({ name: t('settings.covers') });
  const cols = infoRow({ name: t('settings.collections') });
  let alive = true;

  async function refreshStats() {
    try {
      const st = await db.stats();
      if (!alive) return;
      tracks.set(fmtNum(st.tracks));
      covers.set(fmtNum(st.covers));
      cols.set(fmtNum(st.collections));
    } catch (e) { console.warn('[Settings] stats', e); }
  }

  const actions = actionsRow([
    {
      icon: 'trash', label: t('settings.clearCovers'),
      onClick: async () => {
        await db.covers.clear();
        tagService.invalidateCovers();
        toast(t('settings.coversCleared'), 'success');
        refreshStats();
      }
    },
    {
      icon: 'alert', label: t('settings.resetLibrary'), kind: 'danger',
      onClick: async () => {
        const ok = await confirmDialog({
          title: t('settings.resetLibrary'), text: t('settings.resetConfirm'),
          confirmLabel: t('common.delete'), danger: true
        });
        if (!ok) return;
        player.stopAll();
        await db.tracks.clear();
        await db.covers.clear();
        await db.profiles.clear();
        await db.loudness.clear();
        await db.kv.set('source', null);
        tagService.invalidateCovers();
        normalization.reset();
        store.setTracks([], null);
        store.setScan({ status: 'idle', total: 0, done: 0, error: null });
        toast(t('settings.libraryReset'), 'success');
        refreshStats();
      }
    }
  ]);
  card.add(tracks, covers, cols, actions);
  refreshStats();
  const un = store.subscribe(['library', 'collections'], refreshStats);
  return { el: card.el, destroy() { alive = false; un(); } };
}