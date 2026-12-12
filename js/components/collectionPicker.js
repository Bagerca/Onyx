/* ONYX · Выбор коллекции для треков + форма создания/редактирования.
Типы коллекций убраны: коллекция — это альбом (название, обложка, описание). */
import collectionService from '../services/collectionService.js';
import { sheetMenu, openModal, toast } from './modal.js';
import { icon } from '../utils/icons.js';
import { esc } from '../utils/helpers.js';
import { t } from '../utils/strings.js';

export function openCollectionForm({ collection = null, onSaved = null } = {}) {
  return new Promise(resolve => {
    const isEdit = !!collection;
    const body = document.createElement('div');
    body.className = 'form-grid';
    body.innerHTML = `
<label class="field form-full"><span class="field-label">${esc(t('collections.name'))}</span>
<input class="input" data-name value="${esc(collection?.name || '')}" placeholder="${esc(t('collections.namePh'))}"></label>
<label class="field form-full"><span class="field-label">${esc(t('collections.desc'))}</span>
<input class="input" data-desc value="${esc(collection?.description || '')}" placeholder="${esc(t('collections.descPh'))}"></label>
<div class="field form-full"><span class="field-label">${esc(t('collections.cover'))}</span>
<div class="col-cover-row">
<div class="col-cover-preview" data-preview>${icon('disc')}</div>
<button class="btn btn-s" data-pick>${icon('plus')}${esc(t('editor.pickCover'))}</button>
<input type="file" accept="image/*" class="hidden" data-file>
</div></div>`;
    let coverFile = null;
    const preview = body.querySelector('[data-preview]');
    if (collection) collectionService.coverUrl(collection).then(u => { if (u) preview.innerHTML = `<img src="${u}" alt="">`; });
    body.querySelector('[data-pick]').addEventListener('click', () => body.querySelector('[data-file]').click());
    body.querySelector('[data-file]').addEventListener('change', e => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      coverFile = f; preview.innerHTML = `<img src="${URL.createObjectURL(f)}" alt="">`;
    });
    let saved = false;
    const m = openModal({
      title: isEdit ? t('collections.edit') : t('collections.create'),
      body,
      actions: [
        { label: t('common.cancel'), kind: 'ghost', onClick: close => { close(); resolve(null); } },
        {
          label: t('common.save'), kind: 'primary', onClick: async close => {
            const name = body.querySelector('[data-name]').value.trim();
            if (!name) { toast(t('collections.needName'), 'warning'); return; }
            const patch = { name, description: body.querySelector('[data-desc]').value.trim() };
            let col;
            if (isEdit) { col = await collectionService.update(collection.id, patch); if (coverFile) col = await collectionService.setCoverFromFile(col.id, coverFile); }
            else { col = await collectionService.create(patch); if (coverFile) col = await collectionService.setCoverFromFile(col.id, coverFile); }
            saved = true; close();
            toast(isEdit ? t('collections.updated') : t('collections.created'), 'success');
            if (onSaved) onSaved(col);
            resolve(col);
          }
        }
      ],
      onClose: () => { if (!saved) resolve(null); }
    });
    void m;
  });
}

export function openCollectionPicker(trackIds) {
  const cols = collectionService.list().slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const items = cols.map(c => ({
    icon: 'disc',
    label: `${c.name} · ${c.trackIds.length}`,
    onClick: async () => { await collectionService.addTracks(c.id, trackIds); toast(t('collections.added', { n: trackIds.length, name: c.name }), 'success'); }
  }));
  items.push({
    icon: 'plus', label: t('collections.createNew'),
    onClick: async () => { const col = await openCollectionForm({}); if (col) { await collectionService.addTracks(col.id, trackIds); toast(t('collections.added', { n: trackIds.length, name: col.name }), 'success'); } }
  });
  sheetMenu({ title: t('collections.addTo'), items });
}
export default { openCollectionPicker, openCollectionForm };