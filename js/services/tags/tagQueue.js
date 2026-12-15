// js/services/tags/tagQueue.js
/* ============================================================
   ONYX · Очередь чтения тегов при сканировании.
   Батч = perf.caps().scanBatch, нативный getMetadataBatch одним
   вызовом моста; патчи копятся тихо и публикуются раз в ~400 мс,
   чтобы список не пересобирался на каждый файл.
   Отмена — токеном: старая очередь не пишет в Store после новой.
   ============================================================ */

import db from '../../utils/db.js';
import store from '../../store.js';
import perf from '../../utils/perf.js';
import { sleep } from '../../utils/helpers.js';
import { toast } from '../../components/modal.js';
import { t } from '../../utils/strings.js';
import { readNativeBatch, readOneJs, probeDuration } from './tagReader.js';

const PUBLISH_MS = 400;
let token = null;

export function stopQueue() {
  if (token) {
    token.cancelled = true;
    token = null;
    console.log('[Tags] очередь чтения отменена');
  }
}

export async function startQueue(tracks) {
  stopQueue();
  const list = Array.isArray(tracks) ? tracks : [];
  if (!list.length) return 0;

  const mine = { cancelled: false };
  token = mine;

  const batch = Math.max(6, perf.caps().scanBatch || 48);
  let done = 0, tagged = 0, pending = [], lastPublish = 0;

  console.log('[Tags] очередь чтения:', list.length, 'файлов, батч', batch);

  const flush = async (force = false) => {
    if (!pending.length) return;
    const now = performance.now();
    if (!force && now - lastPublish < PUBLISH_MS) return;
    const chunk = pending;
    pending = [];
    lastPublish = now;

    store.patchTracks(chunk);
    store.touchLibrary();
    try {
      const rows = chunk.map(p => {
        const base = store.findTrack(p.id);
        return base ? { ...base, ...p } : null;
      }).filter(Boolean);
      if (rows.length) await db.tracks.putMany(rows);
    } catch (e) {
      console.warn('[Tags] flush db:', e && e.message);
    }
  };

  try {
    for (let i = 0; i < list.length; i += batch) {
      if (mine.cancelled) return tagged;
      const slice = list.slice(i, i + batch);

      let patches = null;
      if (slice[0].source === 'native') patches = await readNativeBatch(slice);
      if (!patches) {
        patches = await Promise.all(slice.map(async tr => {
          try {
            const p = await readOneJs(tr);
            if (p) tagged++;
            return p;
          } catch (e) {
            console.warn('[Tags] файл пропущен:', tr.name, e && (e.type || e.message));
            return null;
          }
        }));
      } else {
        tagged += patches.filter(Boolean).length;
      }

      if (mine.cancelled) return tagged;

      const results = await Promise.all(slice.map(async (tr, k) => {
        const p = patches[k] || { id: tr.id };
        if (!(p.duration > 0) && !(tr.duration > 0)) {
          const dur = await probeDuration(tr);
          if (dur > 0) p.duration = dur;
        }
        return p;
      }));

      if (mine.cancelled) return tagged;

      for (const p of results) if (p) pending.push(p);
      done += slice.length;
      store.setScan({ done });
      await flush();
      await sleep(0);
    }

    await flush(true);
    if (!mine.cancelled) {
      store.setScan({ status: 'done' });
      if (tagged) toast(t('toast.tagsDone', { n: tagged }), 'success');
      console.log(`[Tags] очередь завершена: ${tagged}/${list.length}`);
    }
    return tagged;
  } catch (e) {
    console.error('[Tags] очередь упала', e);
    await flush(true).catch(() => {});
    store.setScan({ status: 'error', error: String((e && e.message) || e) });
    return tagged;
  } finally {
    if (token === mine) token = null;
  }
}

export default { startQueue, stopQueue };