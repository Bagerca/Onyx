// js/components/player/queueSync.js
/* ============================================================
ONYX · Синхронизация нативной очереди — ЕДИНСТВЕННЫЙ владелец
сигнатуры очереди (бывшая module-level nativeQueueSig).
Вынесено из components/player.js, логика 1:1:
· payload(ids) — треки из Store в формат моста (uri/title/artist/album);
· sigOf(ids)   — дешёвая сигнатура состава;
· sync(force)  — updateQueue только при смене сигнатуры (или force);
· isCurrent/remember — оптимизация playTrack: тап по треку в ТОЙ ЖЕ
  очереди не пересылает MediaItem через мост, а зовёт seekToIndex;
· reset() — обязателен после перезаписи файла (reloadCurrent) и в
  stopAll, иначе Media3 продолжал бы играть старый источник.
Движок берётся через getEngine(): он выбирается фасадом в init().
============================================================ */
import store from '../../store.js';

const P = () => store.get().player;

export function createQueueSync({ getEngine }) {
  let nativeQueueSig = null;

  function payload(ids) {
    const out = [];
    for (const id of ids) {
      const tr = store.findTrack(id);
      if (!tr) continue;
      out.push({ id: tr.id, uri: tr.uri || tr.path || '', title: tr.title || tr.name || '', artist: tr.artist || '', album: tr.album || '' });
    }
    return out;
  }

  function sigOf(ids) { return ids.length + ':' + ids.join(','); }

  function sync(force = false) {
    const engine = getEngine();
    if (!engine || !engine.queueMode || !P().currentId) return;
    const sig = sigOf(P().queue);
    if (!force && sig === nativeQueueSig) return;
    nativeQueueSig = sig;
    engine.updateQueue(payload(P().queue));
  }

  // TODO: Future Enhancement — reorder очереди (Media3 moveMediaItem).
  return {
    payload,
    sigOf,
    sync,
    isCurrent: sig => sig === nativeQueueSig,
    remember: sig => { nativeQueueSig = sig; },
    reset: () => { nativeQueueSig = null; },
  };
}

export default { createQueueSync };