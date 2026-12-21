// js/views/collections/importDialog.js
/* ============================================================
ONYX · «Собрать по тегам» — диалог импорта альбомов.
Выделено из listView.openImport. Режим всегда 'album':
исполнители — отдельная производная коллекция, дублировать её
незачем (селект «Группировать по» удалён ранее).
Результат merge-импорта {created, updated, added} собирается в
один тост ровно как раньше; после успеха зовётся onImported()
(оркестратор перерисовывает сетку).
Контракт: openImportDialog({ onImported }) → modal.
============================================================ */
import collectionService from '../../services/collectionService.js';
import { openModal, toast } from '../../components/modal.js';
import { esc } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';

export function openImportDialog({ onImported = () => {} } = {}) {
  const body = document.createElement('div');
  body.className = 'form-grid';
  body.innerHTML = `
<label class="field form-full"><span class="field-label">${esc(t('collections.importMin'))}</span>
<input class="input" data-min type="number" min="1" max="50" value="2"></label>
<p class="muted form-full form-hint">${esc(t('collections.importHint'))}</p>`;

  return openModal({
    title: t('collections.import'),
    body,
    actions: [
      { label: t('common.cancel'), kind: 'ghost' },
      {
        label: t('collections.importRun'), kind: 'primary', onClick: async close => {
          try {
            const res = await collectionService.importByTag(
              'album',
              Number(body.querySelector('[data-min]').value) || 2
            );
            close();
            const created = res.created || 0, updated = res.updated || 0, added = res.added || 0;
            let msg;
            if (created && updated) msg = t('collections.imported', { n: created }) + ' · ' + t('collections.importMerged', { n: updated, added });
            else if (created) msg = t('collections.imported', { n: created });
            else if (updated) msg = t('collections.importMerged', { n: updated, added });
            else msg = t('collections.importNone');
            toast(msg, (created || updated) ? 'success' : 'info');
            try { onImported(); } catch (e) { console.warn('[Collections] onImported', e && e.message); }
          } catch (e) {
            console.error('[Collections] импорт не удался', e);
            toast(t('collections.importNone'), 'error');
          }
        }
      }
    ]
  });
}

export default { openImportDialog };