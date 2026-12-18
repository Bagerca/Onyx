// js/views/settings/sections/storageSection.js
/* ============================================================
ONYX · Секция «Хранилище»: статистика IndexedDB, очистка кэша.
ОПТИМИЗАЦИЯ: три count()-запроса к IndexedDB не чаще раза в секунду.
ФИКС СБРОСА: сброс библиотеки удаляет и коллекции
(db.collections + store.collections) — раньше папки оставались.
ЦВЕТА ТРЕКОВ: сброс чистит RAM + kv-зеркало (trackColorService.reset).
Файл onyx-colors.json в папке музыки НЕ удаляется — это данные
пользователя: следующий скан той же папки вернёт палитру.
НОВОЕ: ОБЪЕДИНЁННЫЕ ПРОФИЛИ (artistMergeService).
· строка «Объединённые профили» показывает число групп и где они
  живут (onyx-artists.json); если папка недоступна для записи —
  честно пишет «только на этом устройстве»;
· сброс библиотеки чистит RAM + kv-зеркало групп, файл в папке
  остаётся: следующий скан той же папки вернёт объединения;
· подсказка объясняет, что переживает сброс, а что нет.
«Очистить кэш обложек» намеренно не трогает ни цвета, ни группы:
auto-цвета привязаны к coverKey (тот же арт → тот же цвет),
группы — к именам, а не к кэшу.
============================================================ */
import store from '../../../store.js';
import db from '../../../utils/db.js';
import player from '../../../components/player.js';
import tagService from '../../../services/tagService.js';
import collectionService from '../../../services/collectionService.js';
import normalization from '../../../services/normalizationService.js';
import trackColorService from '../../../services/trackColorService.js';
import artistMergeService from '../../../services/artistMergeService.js';
import { sectionCard, infoRow, actionsRow, hintText } from '../../../components/controls.js';
import { debounce } from '../../../utils/helpers.js';
import { t, fmtNum } from '../../../utils/strings.js';
import { toast, confirmDialog } from '../../../components/modal.js';

export function create() {
  const card = sectionCard(t('settings.storage'));
  const tracks = infoRow({ name: t('settings.tracks') });
  const covers = infoRow({ name: t('settings.covers') });
  const cols = infoRow({ name: t('settings.collections') });
  const merges = infoRow({
    name: t('settings.artistMerges'),
    desc: t('settings.artistMergesDesc', { file: artistMergeService.ARTISTS_FILE }),
  });
  let alive = true, running = false, pending = false;

  async function refreshStats() {
    if (!alive) return;
    if (running) { pending = true; return; }
    running = true;
    try {
      const st = await db.stats();
      if (!alive) return;
      tracks.set(fmtNum(st.tracks));
      covers.set(fmtNum(st.covers));
      cols.set(fmtNum(st.collections));
    } catch (e) { console.warn('[Settings] stats', e); }
    finally {
      running = false;
      if (pending && alive) { pending = false; setTimeout(refreshStats, 1000); }
    }
  }
  const refreshDebounced = debounce(refreshStats, 1000);

  /* Группы объединения: число + честный статус носителя. */
  function refreshMerges() {
    if (!alive) return;
    try {
      const st = artistMergeService.stats();
      merges.set(fmtNum(st.groups));
      merges.setDesc(st.fileLoaded
        ? t('settings.artistMergesDesc', { file: st.file })
        : t('settings.artistMergesLocal'));
    } catch (e) { console.warn('[Settings] счётчик объединений:', e && e.message); }
  }

  const actions = actionsRow([
    {
      icon: 'trash', label: t('settings.clearCovers'),
      onClick: async () => {
        await db.covers.clear();
        tagService.invalidateCovers();
        collectionService.invalidateCovers();
        /* Цвета и группы не сбрасываем: это данные, а не кэш. */
        console.log('[Settings] кэш обложек очищен');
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
        // Коллекции — часть индекса библиотеки, сбрасываем вместе с ним.
        await db.collections.clear();
        await db.kv.set('source', null);
        tagService.invalidateCovers();
        collectionService.invalidateCovers();
        normalization.reset();
        /* Цвета треков: RAM + kv. Файл onyx-colors.json остаётся. */
        try { await trackColorService.reset(); }
        catch (e) { console.warn('[Settings] сброс кэша цветов:', e && e.message); }
        /* Объединённые профили: RAM + kv. Файл onyx-artists.json остаётся —
           следующий скан той же папки вернёт группы. */
        try { await artistMergeService.reset(); }
        catch (e) { console.warn('[Settings] сброс групп профилей:', e && e.message); }
        store.setTracks([], null);
        store.setCollections([]);
        store.setScan({ status: 'idle', total: 0, done: 0, error: null });
        console.log('[Settings] библиотека сброшена: индекс, обложки, профили, громкость, коллекции, цвета и группы (RAM/kv); сайдкары в папке сохранены');
        toast(t('settings.libraryReset'), 'success');
        refreshStats();
        refreshMerges();
      }
    }
  ]);

  card.add(tracks, covers, cols, merges, actions, hintText(t('settings.sidecarHint')));
  refreshStats();
  refreshMerges();

  const un = store.subscribe(['library', 'collections'], refreshDebounced,
    s => [s.library.tracks, s.collections]);
  /* Группы могли объединить/разъединить на другом экране. */
  const onArtistsChanged = () => refreshMerges();
  window.addEventListener('onyx:artists-changed', onArtistsChanged);

  return {
    el: card.el,
    destroy() {
      alive = false;
      un();
      window.removeEventListener('onyx:artists-changed', onArtistsChanged);
    }
  };
}