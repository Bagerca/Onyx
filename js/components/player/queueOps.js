// js/components/player/queueOps.js
/* ============================================================
ONYX · Очередь = ТОЛЬКО ручные добавления (новая модель).
ИЗМЕНЕНО: воспроизведение больше не наполняет очередь.
· playNow(id, source) / setQueue(ids, startId, source) — сигнатуры
  прежние, но теперь это «играть из источника»: трек запускается,
  очередь НЕ трогается; порядок источника запоминается для
  продолжения (queueContext);
· addToQueue / addManyToQueue / playNext — единственные писатели
  очереди (плюс правки из шторки);
· ПОТРЕБЛЕНИЕ: заигравший трек уходит из очереди (consumeThrough),
  иначе продолжение из источника пересобирало бы движок с той же
  очередью и зацикливало её. При repeat=all потребление выключено —
  движок крутит «current + очередь» по кругу;
· ПРОДОЛЖЕНИЕ: когда очередь исчерпана, следующий трек берётся из
  ИСТОЧНИКА последнего играющего (библиотека/альбом/артист/список)
  и играется БЕЗ добавления в очередь;
· notePlayback(id, src) — память источника per-track: явный src
  перезаписывает, без src сохраняется прежний (тап по треку очереди
  не теряет контекст его добавления).
Список воспроизведения движка строит queueSync.playbackIds() —
единственный владелец правила «current + очередь».
============================================================ */
import store from '../../store.js';
import { toast } from '../modal.js';
import { t } from '../../utils/strings.js';
import * as queueContext from '../../services/queueContext.js';

const P = () => store.get().player;
const sources = () => P().queueSources || {};

export function createQueueOps({ getEngine, playTrack, seek, queue }) {
  /* Последний использованный источник — фолбэк для прямых запусков. */
  let lastSource = { ...queueContext.LIBRARY_SOURCE };
  const currentSource = () => lastSource;

  /** Память источника трека (играет или стоит в очереди). */
  function notePlayback(id, src) {
    if (!id) return lastSource;
    const existing = sources()[id];
    const s = queueContext.normalize(src || existing || lastSource);
    lastSource = s;
    if (src || !existing) {
      store.setPlayer({ queueSources: { ...sources(), [id]: s } });
    }
    return s;
  }

  function rememberMany(ids, src) {
    const s = queueContext.normalize(src || lastSource);
    lastSource = s;
    const map = { ...sources() };
    for (const id of ids) map[id] = s;
    store.setPlayer({ queueSources: map });
    return s;
  }

  /** Заигравший трек (и всё до него) уходит из очереди «далее».
   *  shuffle: убираем только сам трек — остальные ещё могут выпасть. */
  function consumeThrough(id) {
    const p = P();
    if (p.repeat === 'all') return false;   // повтор крутит очередь целиком
    const q = p.queue || [];
    const i = q.indexOf(id);
    if (i < 0) return false;
    const rest = p.shuffle ? q.filter(x => x !== id) : q.slice(i + 1);
    store.setPlayer({ queue: rest });
    queue.sync();
    console.log('[Queue] трек из очереди заиграл — далее осталось', rest.length);
    return true;
  }

  /* ---------- продолжение из источника (БЕЗ enqueue) ---------- */
  function sourceContinuation() {
    const p = P();
    const id = p.currentId;
    if (!id) return null;
    const src = sources()[id] || lastSource;
    const exclude = new Set(p.queue || []);
    exclude.add(id);
    const next = queueContext.nextAfter(id, src, exclude);
    if (!next) return null;
    const tr = store.findTrack(next);
    return tr ? { id: next, track: tr, source: queueContext.normalize(src), label: queueContext.label(src) } : null;
  }

  /** Что заиграет следующим: очередь, иначе источник (для футера). */
  function continuation() {
    const p = P();
    const ids = queue.playbackIds();
    const i = ids.indexOf(p.currentId);
    const nid = i >= 0 ? ids[i + 1] : ids[0];
    if (nid) {
      const tr = store.findTrack(nid);
      if (tr) return { id: nid, track: tr, source: sources()[nid] || lastSource, label: t('player.queue') };
    }
    return sourceContinuation();
  }

  function playSourceContinuation() {
    const cont = sourceContinuation();
    if (!cont) return false;
    console.log('[Queue] очередь исчерпана — продолжаю из «' + cont.label + '»:', cont.track.name);
    playTrack(cont.id, { autoplay: true, source: cont.source });
    return true;
  }

  /* ---------- явный запуск списка: играть, НЕ класть в очередь ---------- */
  function setQueue(ids, startId, source) {
    const list = [...new Set((ids || []).filter(Boolean))];
    if (!list.length) return;
    const src = source || { kind: 'list', ids: list, name: '' };
    const id = startId && list.includes(startId) ? startId : list[0];
    playTrack(id, { autoplay: true, source: src });
  }

  /* ---------- «Играть сейчас»: запуск без изменения очереди ---------- */
  function playNow(id, source) {
    if (!id) return;
    playTrack(id, { autoplay: true, source: source || null });
  }

  /* ---------- «В очередь»: конец списка, текущий не прерывается ---------- */
  function addToQueue(id, source) {
    if (!id) return;
    const p = P();
    if (p.currentId === id || (p.queue || []).includes(id)) {
      toast(t('queue.already'), 'info', 2000);
      return;
    }
    const s = notePlayback(id, source || null);
    store.setPlayer({ queue: [...(p.queue || []), id] });
    if (!p.currentId) {
      playTrack(id, { autoplay: true, source: s });
      toast(t('queue.started'), 'success');
    } else {
      queue.sync();
      toast(t('queue.added'), 'success');
    }
  }

  /** Массовое добавление (режим выбора): один store-патч, один sync. */
  function addManyToQueue(rawIds, source) {
    const list = [...new Set((rawIds || []).filter(Boolean))];
    if (!list.length) return 0;
    const p = P();
    const q = p.queue || [];
    const fresh = list.filter(id => !q.includes(id) && id !== p.currentId && store.findTrack(id));
    if (!fresh.length) return 0;
    const s = rememberMany(fresh, source);
    store.setPlayer({ queue: [...q, ...fresh] });
    if (!p.currentId) playTrack(fresh[0], { autoplay: true, source: s });
    else queue.sync();
    console.log('[Queue] массовое добавление:', fresh.length, 'треков');
    return fresh.length;
  }

  function playNext(id, source) {
    if (!id) return;
    const p = P();
    if (!p.currentId) { addToQueue(id, source); return; }
    const q = (p.queue || []).filter(x => x !== id);
    const at = q.indexOf(p.currentId);
    q.splice(at >= 0 ? at + 1 : 0, 0, id);
    notePlayback(id, source || null);
    store.setPlayer({ queue: q });
    queue.sync(true);
    toast(t('toast.queueNext'), 'success');
  }

  /* ---------- правки очереди из шторки ---------- */
  function removeFromQueue(id) {
    const p = P();
    const q = p.queue || [];
    const i = q.indexOf(id);
    if (i < 0) return false;
    const rest = q.filter(x => x !== id);
    const map = { ...sources() };
    delete map[id];
    store.setPlayer({ queue: rest, queueSources: map });
    if (p.currentId === id) {
      /* repeat=all: current ещё в очереди — убираем из списка,
         но воспроизведение продолжаем с той же позиции. */
      queue.replace(p.position || 0, !!p.playing);
    } else {
      queue.sync(true);
    }
    return true;
  }

  function moveInQueue(from, to) {
    const p = P();
    const q = (p.queue || []).slice();
    if (from === to || from < 0 || to < 0 || from >= q.length || to >= q.length) return false;
    const [x] = q.splice(from, 1);
    q.splice(to, 0, x);
    store.setPlayer({ queue: q });
    /* Порядок Media3 сам не переставляет — пересобираем с той же позицией. */
    const engine = getEngine();
    if (engine.queueMode && p.currentId) queue.replace(p.position || 0, !!p.playing);
    else queue.sync(true);
    return true;
  }

  function clearQueue() {
    const p = P();
    const map = {};
    if (p.currentId && sources()[p.currentId]) map[p.currentId] = sources()[p.currentId];
    store.setPlayer({ queue: [], queueSources: map });
    if (p.currentId) queue.replace(p.position || 0, !!p.playing);
    else queue.reset();
  }

  function snapshot() {
    const p = P();
    return { queue: (p.queue || []).slice(), queueSources: { ...sources() }, currentId: p.currentId };
  }

  function restore(snap) {
    if (!snap) return;
    store.setPlayer({ queue: snap.queue.slice(), queueSources: { ...(snap.queueSources || {}) } });
    queue.sync(true);
  }

  function syncQueue() { queue.sync(true); }

  /* ---------- навигация ---------- */
  function nextIndex() {
    const { currentId, shuffle, repeat } = P();
    const ids = queue.playbackIds();
    if (!ids.length) return null;
    if (shuffle && ids.length > 1) {
      let i;
      do { i = Math.floor(Math.random() * ids.length); } while (ids[i] === currentId);
      return i;
    }
    const i = ids.indexOf(currentId);
    if (i >= 0 && i + 1 < ids.length) return i + 1;
    if (i < 0) return 0;
    if (repeat === 'all') return 0;
    return null;
  }

  function next(auto = false) {
    const engine = getEngine();
    const p = P();
    const ids = queue.playbackIds();
    const i = ids.indexOf(p.currentId);
    /* Натив умеет ходить сам, пока в списке есть следующий. */
    if (engine.queueMode && !p.shuffle && p.repeat !== 'all' && i >= 0 && i + 1 < ids.length) {
      engine.next().catch(() => {});
      return;
    }
    const idx = nextIndex();
    if (idx != null) { playTrack(ids[idx]); return; }
    if (playSourceContinuation()) return;
    try { engine.pause(); } catch (_) { /* noop */ }
    store.setPlayer({ playing: false });
    console.log('[Queue] конец очереди и источника — воспроизведение остановлено');
  }

  function prev() {
    const engine = getEngine();
    const { currentId, position } = P();
    if (position > 3) { seek(0); return; }
    const ids = queue.playbackIds();
    const i = ids.indexOf(currentId);
    if (i > 0) { playTrack(ids[i - 1]); return; }
    if (engine.queueMode) { engine.prev().catch(() => {}); return; }
    seek(0);
  }

  function onEnded() {
    const engine = getEngine();
    if (P().repeat === 'one') { seek(0); engine.play(); return; }
    next(true);
  }

  return {
    setQueue, playNow, addToQueue, addManyToQueue, playNext, clearQueue, syncQueue,
    removeFromQueue, moveInQueue, snapshot, restore,
    continuation, currentSource, next, prev, onEnded,
    notePlayback, consumeThrough,
  };
}

export default { createQueueOps };