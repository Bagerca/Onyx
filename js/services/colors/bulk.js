// js/services/colors/bulk.js
/* ============================================================
ONYX · Массовый авто-подбор цветов треков.
Правила прежние, ДОСЛОВНО:
· параллелизм = perf.caps().coversConcurrency (тир устройства);
· отмена МЕЖДУ треками (каждый трек атомарен);
· manual сохраняется (kept), актуальный auto считается окрашенным
  (colored без painted), без обложки — skipped;
· Store.library.scan НЕ трогаем — scanline не врёт «Сканирование»;
· один persistNow в конце (и при падении — тоже);
· форма результата {ok,total,done,colored,painted,skipped,kept,
  cancelled,ms} и busy-ответ — байт-в-байт прежние.

ИЗМЕНЕНО: свежесть auto решает предикат isFresh(entry, track),
инъектируемый фасадом; ФОЛБЭК теперь тоже общий — algo.autoFresh
(coverKey + версия алгоритма), а не локальное сравнение coverKey.
Legacy-записи v1 перекрашиваются массово (painted растёт), ручные
не трогаются. Версия алгоритма берётся из чистого colors/algo.js,
поэтому модуль не зависит от состояния sidecar.js.
Зависимости ИНЪЕКТИРУЮТСЯ фасадом (паттерн player/queueSync):
ensureReady/entryOf/computeAuto/emit/persistNow/isFresh —
обратных импортов фасада нет, циклов нет.
============================================================ */
import store from '../../store.js';
import perf from '../../utils/perf.js';
import { sleep } from '../../utils/helpers.js';
import { audit } from '../../utils/audit.js';
import { autoFresh } from './algo.js';

/**
 * @param {Object} deps
 * @param {()=>Promise} deps.ensureReady   init() фасада (ленивая загрузка)
 * @param {(track:Object)=>Object|null} deps.entryOf
 * @param {(track:Object)=>Promise<string|null>} deps.computeAuto
 * @param {(id:string|null)=>void} deps.emit
 * @param {()=>Promise} deps.persistNow
 * @param {(entry:Object,track:Object)=>boolean} [deps.isFresh]
 */
export function createColorBulk({ ensureReady, entryOf, computeAuto, emit, persistNow, isFresh = null }) {
  let running = false;
  const isEntryFresh = typeof isFresh === 'function' ? isFresh : autoFresh;

  /**
   * @param {{onProgress?:Function,isCancelled?:Function}} hooks
   * @returns {{ok,total,done,colored,painted,skipped,kept,cancelled,ms}}
   */
  async function run(hooks = {}) {
    if (running) return { ok: false, reason: 'busy', total: 0, done: 0, colored: 0, painted: 0, skipped: 0, kept: 0, cancelled: false, ms: 0 };
    await ensureReady();
    running = true;
    const onProgress = typeof hooks.onProgress === 'function' ? hooks.onProgress : () => {};
    const cancelled = typeof hooks.isCancelled === 'function' ? hooks.isCancelled : () => false;
    const tracks = store.get().library.tracks.slice();
    const total = tracks.length;
    const batch = Math.max(2, perf.caps().coversConcurrency);
    const t0 = performance.now();
    let done = 0, colored = 0, painted = 0, skipped = 0, kept = 0, isCancelled = false;
    const report = () => { try { onProgress({ done, total }); } catch (e) { console.warn('[TrackColor] onProgress', e && e.message); } };
    audit('color.bulk.start', { total });
    console.log('[TrackColor] массовый подбор:', total, 'треков, параллелизм', batch);
    report();
    try {
      for (let i = 0; i < tracks.length; i += batch) {
        if (cancelled()) { isCancelled = true; break; }
        const slice = tracks.slice(i, i + batch);
        await Promise.all(slice.map(async tr => {
          if (cancelled()) return;
          const freshTrack = store.findTrack(tr.id);
          if (!freshTrack) { skipped++; done++; report(); return; }
          const e = entryOf(freshTrack);
          if (e && e.src === 'manual') { kept++; done++; report(); return; }
          if (isEntryFresh(e, freshTrack)) { colored++; done++; report(); return; }
          const hex = await computeAuto(freshTrack);
          done++;
          if (hex) { colored++; painted++; emit(freshTrack.id); }
          else skipped++;
          report();
        }));
        await sleep(0); // уступаем кадр — прогресс/кнопка отмены дышат
      }
      if (cancelled()) isCancelled = true;
      await persistNow();
    } catch (e) {
      console.error('[TrackColor] bulk упал:', e);
      await persistNow().catch(() => {});
    } finally {
      running = false;
    }
    const ms = Math.round(performance.now() - t0);
    audit('color.bulk.done', { total, colored, painted, skipped, kept, cancelled: isCancelled || undefined, ms });
    console.log(`[TrackColor] итог: окрашено ${colored} (новых ${painted}), без обложки ${skipped}, ручных ${kept}` +
      (isCancelled ? ', отменено' : '') + `, ${ms} мс`);
    return { ok: true, total, done, colored, painted, skipped, kept, cancelled: isCancelled, ms };
  }

  return { run, get running() { return running; } };
}

export default { createColorBulk };