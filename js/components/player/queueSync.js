// js/components/player/queueSync.js
/* ============================================================
ONYX · Синхронизация нативной очереди — владелец сигнатуры.
ИЗМЕНЕНО (ОЧЕРЕДЬ = ТОЛЬКО РУЧНОЕ): нативный движок больше не
получает «очередь намерения» как есть. Он получает СПИСОК
ВОСПРОИЗВЕДЕНИЯ: [current, …ручная очередь] (или саму очередь,
если current в ней). Поэтому:
· playbackIds() — ЕДИНЫЙ владелец правила «что играет движок»;
  его же берут queueOps и фасад (двух копий правила нет);
· playbackIdsFor(id) — тот же список для трека, который вот-вот
  станет текущим (facade playTrack до записи currentId);
· sync/replace строят payload и сигнатуру от playbackIds, а не
  от P().queue — иначе текущий трек вне очереди выпадал бы из
  Media3 и «далее» не работало.
Контракт прежний: payload/sigOf/sync/replace/isCurrent/remember/
reset + два новых геттера. replace() по-прежнему пересобирает
очередь целиком с сохранением позиции и play/pause.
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
      out.push({
        id: tr.id,
        uri: tr.uri || tr.path || '',
        title: tr.title || tr.name || '',
        artist: tr.artist || '',
        album: tr.album || '',
      });
    }
    return out;
  }

  function sigOf(ids) { return ids.length + ':' + ids.join(','); }

  /** Список воспроизведения движка: current + ручная очередь. */
  function playbackIds() {
    const p = P();
    const q = p.queue || [];
    const cur = p.currentId;
    if (cur && !q.includes(cur)) return [cur, ...q];
    return q.slice();
  }

  /** То же, но для трека, который станет текущим (до setPlayer). */
  function playbackIdsFor(id) {
    const q = P().queue || [];
    if (!id) return q.slice();
    return q.includes(id) ? q.slice() : [id, ...q];
  }

  /** Дешёвая синхронизация состава (добавление/удаление). */
  function sync(force = false) {
    const engine = getEngine();
    if (!engine || !engine.queueMode || !P().currentId) return;
    const ids = playbackIds();
    const sig = sigOf(ids);
    if (!force && sig === nativeQueueSig) return;
    nativeQueueSig = sig;
    engine.updateQueue(payload(ids));
  }

  /** Полная пересборка (смена ПОРЯДКА): позиция и play/pause живут. */
  function replace(position = 0, autoplay = true) {
    const engine = getEngine();
    if (!engine || !engine.queueMode) return;
    const ids = playbackIds();
    if (!ids.length) return;
    const index = Math.max(0, ids.indexOf(P().currentId));
    nativeQueueSig = sigOf(ids);
    engine.setQueue(payload(ids), index, position, autoplay)
      .catch(e => console.warn('[Player] queue replace:', e && e.message));
  }

  return {
    payload,
    sigOf,
    sync,
    replace,
    playbackIds,
    playbackIdsFor,
    isCurrent: sig => sig === nativeQueueSig,
    remember: sig => { nativeQueueSig = sig; },
    reset: () => { nativeQueueSig = null; },
  };
}

export default { createQueueSync };