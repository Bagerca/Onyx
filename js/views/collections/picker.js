// js/views/collections/picker.js
/* ============================================================
ONYX · Пикер треков для добавления в коллекцию.
Вынесен из детали:有自己的 модалка, свой виртуальный список и
свой контроллер выделения — детали про его внутренности знать
не нужно, только колбэк onAdded.
Разметка строки — trackCard.pickerRow, поведение — trackList,
фильтр/сортировка — общие utils/search + utils/sorters.
============================================================ */
import store from '../../store.js';
import collectionService from '../../services/collectionService.js';
import VirtualList from '../../components/virtualList.js';
import { pickerRow } from '../../components/trackCard.js';
import { createTrackList } from '../../components/trackList.js';
import { openModal, toast } from '../../components/modal.js';
import { TRACK_CMP, makeSort } from '../../utils/sorters.js';
import { matchesQuery } from '../../utils/search.js';
import { icon } from '../../utils/icons.js';
import { esc, debounce } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';

/**
 * @param {Object} c коллекция (id + trackIds на момент открытия)
 * @param {{onAdded?:Function}} hooks
 */
export function openTrackPicker(c, { onAdded = () => {} } = {}) {
  if (!c) return null;
  const selected = new Set();
  const body = document.createElement('div');
  body.className = 'picker';
  body.innerHTML = `
<div class="searchbar">${icon('search')}<input class="input" data-psearch type="search" placeholder="${esc(t('library.search'))}"></div>
<div class="picker-bar"><span class="muted" data-pcount></span><button class="btn btn-s btn-ghost" data-pall>${esc(t('collections.selectAll'))}</button></div>
<div class="vlist picker-list" data-plist></div>`;
  const plistEl = body.querySelector('[data-plist]');
  const countEl = body.querySelector('[data-pcount]');
  const searchEl = body.querySelector('[data-psearch]');
  let filtered = [];

  const pv = new VirtualList(plistEl, tr => pickerRow(tr, { selected: selected.has(tr.id) }),
    { rowH: 64, keyOf: tr => tr.id });
  const syncCount = () => { countEl.textContent = t('collections.selected', { n: selected.size }); };

  const pl = createTrackList(plistEl, {
    rowSel: '.picker-row',
    idAttr: 'data-pid',
    moreSel: null,
    onActivate: tid => {
      if (!tid) return;
      if (selected.has(tid)) selected.delete(tid); else selected.add(tid);
      pv.update();
      syncCount();
    },
  });
  const dispose = () => { pl.destroy(); pv.destroy(); };

  function compute() {
    const q = searchEl.value;
    const inCol = new Set(c.trackIds);
    filtered = store.get().library.tracks.filter(tr => !inCol.has(tr.id) && matchesQuery(q, tr.title, tr.artist, tr.album));
    filtered.sort(makeSort(TRACK_CMP, 'title', 'asc', 'title'));
    pv.setItems(filtered);
    syncCount();
  }

  searchEl.addEventListener('input', debounce(compute, 180));
  body.querySelector('[data-pall]').addEventListener('click', () => {
    filtered.forEach(tr => selected.add(tr.id));
    pv.update();
    syncCount();
  });

  const modal = openModal({
    title: t('collections.addTracks'), body, wide: true,
    actions: [
      { label: t('common.cancel'), kind: 'ghost', onClick: close => { dispose(); close(); } },
      {
        label: t('collections.addSelected'), kind: 'primary', onClick: async close => {
          if (!selected.size) { toast(t('collections.nothingSelected'), 'warning'); return; }
          await collectionService.addTracks(c.id, [...selected]);
          const n = selected.size;
          dispose(); close();
          try { onAdded(); } catch (e) { console.warn('[Collections] onAdded', e && e.message); }
          toast(t('collections.added', { n, name: c.name }), 'success');
        }
      }
    ],
    onClose: dispose
  });
  compute();
  return modal;
}

// TODO: Future Enhancement — фильтр «только с обложкой» и пакетный выбор по альбому.
export default { openTrackPicker };