// js/services/loudness/bulk.js
/* ============================================================
ONYX · Массовый анализ громкости (фоновая очередь).
Паттерн colors/bulk.js: зависимости ИНЪЕКТИРУЮТСЯ фасадом
(normalizationService), обратных импортов нет — циклов нет.

Правила:
· параллелизм ЩАДИТ память: whole-file декод — это десятки МБ,
  поэтому 1 задача на экономном тире и не больше 2 на остальных
  (perf.caps().coversConcurrency здесь НЕ используется: он
  рассчитан на лёгкие обложки);
· отмена МЕЖДУ треками и ВНУТРИ скана не требуется — каждый трек
  атомарен, прогресс идёт по завершённым трекам;
· уже свежие записи пропускаются ('fresh'), битые считаются
  'failed' и не переизмеряются на каждом проходе;
· Store.library.scan НЕ трогаем: scanline не должен врать
  «Сканирование», прогресс локальный в карточке настроек;
· уход с экрана / выключение настройки останавливает цикл.
============================================================ */
import store from '../../store.js';
import perf from '../../utils/perf.js';
import { sleep } from '../../utils/helpers.js';
import { audit } from '../../utils/audit.js';

/**
 * @param {Object} deps
 * @param {(track:Object)=>Promise<'fresh'|'measured'|'failed'>} deps.ensureMeasured
 * @param {(id:string|null)=>void} deps.emit
 */
export function createLoudnessBulk({ ensureMeasured, emit }) {
  let running = false;

  async function run(hooks = {}) {
    if (running) {
      return { ok: false, reason: 'busy', total: 0, done: 0, measured: 0, fresh: 0, failed: 0, cancelled: false, ms: 0 };
    }
    running = true;
    const onProgress = typeof hooks.onProgress === 'function' ? hooks.onProgress : () => {};
    const cancelled = typeof hooks.isCancelled === 'function' ? hooks.isCancelled : () => false;
    const tracks = store.get().library.tracks.slice();
    const total = tracks.length;
    const batch = perf.isLow() ? 1 : 2;
    const t0 = performance.now();
    let done = 0, measured = 0, fresh = 0, failed = 0, isCancelled = false;

    const report = () => {
      try { onProgress({ done, total }); }
      catch (e) { console.warn('[Norm] onProgress', e && e.message); }
    };

    audit('loudness.bulk.start', { total, batch });
    console.log('[Norm] массовый анализ громкости:', total, 'треков, параллелизм', batch);
    report();

    try {
      for (let i = 0; i < tracks.length; i += batch) {
        if (cancelled()) { isCancelled = true; break; }
        const slice = tracks.slice(i, i + batch);
        await Promise.all(slice.map(async tr => {
          if (cancelled()) return;
          const live = store.findTrack(tr.id);
          if (!live) { failed++; done++; report(); return; }
          let state = 'failed';
          try { state = await ensureMeasured(live); }
          catch (e) { console.warn('[Norm] bulk-трек:', live.name, e && e.message); }
          done++;
          if (state === 'fresh') fresh++;
          else if (state === 'measured') { measured++; emit(live.id); }
          else failed++;
          report();
        }));
        await sleep(0);   // уступаем кадр: прогресс и кнопка отмены дышат
      }
      if (cancelled()) isCancelled = true;
    } catch (e) {
      console.error('[Norm] массовый анализ упал:', e);
    } finally {
      running = false;
    }

    const ms = Math.round(performance.now() - t0);
    audit('loudness.bulk.done', { total, measured, fresh, failed, cancelled: isCancelled || undefined, ms });
    console.log(`[Norm] итог анализа: измерено ${measured}, уже было ${fresh}, не удалось ${failed}` +
      (isCancelled ? ', отменено' : '') + `, ${ms} мс`);
    return { ok: true, total, done, measured, fresh, failed, cancelled: isCancelled, ms };
  }

  return { run, get running() { return running; } };
}

export default { createLoudnessBulk };