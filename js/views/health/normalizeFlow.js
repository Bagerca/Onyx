// js/views/health/normalizeFlow.js
/* ============================================================
ONYX · Массовые операции экрана настройки треков.
Выделено из healthView: «Заполнить названия» и «Нормализовать
имена» больше не живут внутри mount().
Правила прежние, ДОСЛОВНО:
· fixTitles — патч title из имени файла одним upsert + один
  putMany; пустых названий нет → информационный тост;
· normalize — план (renameService.buildPlan) → confirm с числами
  (переименовать / пропуски / уже канон) → последовательный цикл
  с отменой между файлами → отчёт тремя числами;
· прогресс ЛОКАЛЬНЫЙ (.scan-banner + progressBar width):
  Store.library.scan НЕ трогаем — scanline не должен врать
  «Сканирование»;
· системный отказ (needRescan / renameUnsupported / nativeMissing)
  прерывает цикл и объясняется отдельным тостом;
· уход с экрана (isAlive=false / destroy) отменяет цикл между
  файлами и не трогает DOM; плеер синхронизирован внутри run().
Контракт: createNormalizeFlow({refs, isAlive, onDone})
→ { fixTitles, normalize, cancel, busy, destroy }.
============================================================ */
import store from '../../store.js';
import db from '../../utils/db.js';
import renameService from '../../services/renameService.js';
import { createProgressBar } from '../../components/progressBar.js';
import { baseName } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';
import { toast, confirmDialog } from '../../components/modal.js';

export function createNormalizeFlow({ refs, isAlive = () => true, onDone = () => {} } = {}) {
  if (!refs) {
    console.warn('[Health] normalizeFlow: refs не переданы — операции не подключены');
    return { fixTitles() {}, normalize() {}, cancel() {}, get busy() { return false; }, destroy() {} };
  }

  let busy = false, cancelled = false;
  const bar = createProgressBar(refs.renameBar, { mode: 'width' });

  const done = () => { try { onDone(); } catch (e) { console.warn('[Health] onDone', e && e.message); } };

  /* ---------- названия из имён файлов ---------- */
  async function fixTitles() {
    if (busy) return;
    const patches = store.get().library.tracks
      .filter(tr => !tr.title || !tr.title.trim())
      .map(tr => ({ id: tr.id, title: baseName(tr.name) }));
    if (!patches.length) { toast(t('health.titlesOk'), 'info'); return; }
    store.upsertTracks(patches);
    await db.tracks.putMany(patches.map(p => store.findTrack(p.id)).filter(Boolean));
    toast(t('health.titlesFixed', { n: patches.length }), 'success');
    done();
  }

  /* ---------- нормализация имён: план → confirm → цикл → отчёт ---------- */
  async function normalize() {
    if (busy || !isAlive()) return;

    let plan;
    try { plan = renameService.buildPlan(); }
    catch (e) {
      console.error('[Health] план переименования не собран', e);
      toast(t('health.normalizeFail'), 'error');
      return;
    }
    if (!plan.items.length) { toast(t('health.normalizeNone'), 'info'); return; }

    const ok = await confirmDialog({
      title: t('health.normalizeTitle'),
      text: t('health.normalizeConfirm', { n: plan.items.length, k: plan.conflicts.length, s: plan.same }),
      confirmLabel: t('health.normalizeRun'),
    });
    if (!ok || !isAlive()) return;

    busy = true; cancelled = false;
    refs.normalize.disabled = true; refs.fixTitles.disabled = true;
    refs.renameCancel.disabled = false;
    refs.renameBanner.classList.remove('hidden');
    refs.renameNum.textContent = '0/' + plan.items.length;
    bar.reset();
    console.log('[Health] массовая нормализация имён:', plan.items.length, 'файлов');

    let result = null;
    try {
      result = await renameService.run(plan, {
        onProgress: p => {
          if (!isAlive()) return;
          refs.renameNum.textContent = p.done + '/' + p.total;
          bar.set(p.total ? p.done / p.total : 0);
        },
        isCancelled: () => cancelled || !isAlive(),
      });
    } catch (e) {
      console.error('[Health] нормализация упала', e);
      toast(t('health.normalizeFail'), 'error');
    }

    busy = false;
    if (!isAlive()) return;   // экран ушёл — DOM не трогаем, плеер синхронизирован внутри run

    refs.renameBanner.classList.add('hidden');
    bar.reset();
    refs.normalize.disabled = false; refs.fixTitles.disabled = false;

    if (result) {
      if (result.cancelled) {
        toast(t('health.normalizeCancelled', { n: result.renamed }), 'info');
      } else if (result.aborted) {
        const why = result.aborted === 'needRescan' ? t('player.needRescan') : t('health.normalizeFail');
        const head = result.renamed ? t('health.normalizeDone', { n: result.renamed }) + ' · ' : '';
        toast(head + why, result.aborted === 'needRescan' ? 'warning' : 'error');
      } else {
        let msg = t('health.normalizeDone', { n: result.renamed });
        const skipped = result.skipped + plan.conflicts.length;
        if (skipped) msg += ' · ' + t('health.normalizeSkipped', { n: skipped });
        if (result.failed) msg += ' · ' + t('health.normalizeFailed', { n: result.failed });
        toast(msg, result.renamed ? 'success' : (result.failed ? 'error' : 'info'));
      }
    }

    done();
  }

  function cancel() {
    if (!busy) return;
    cancelled = true;
    refs.renameCancel.disabled = true;
    console.log('[Health] отмена нормализации по запросу');
  }

  return {
    fixTitles,
    normalize,
    cancel,
    get busy() { return busy; },
    destroy() {
      cancelled = true;   // цикл остановится между файлами (каждый rename атомарен)
      bar.destroy();
    },
  };
}

export default { createNormalizeFlow };