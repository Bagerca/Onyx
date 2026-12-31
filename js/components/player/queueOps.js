// js/components/player/queueOps.js
/* ============================================================
ONYX · Очередь и навигация поверх ОДНОЙ последовательности.

МОДЕЛЬ (окончательная):
· контекст (player.context) — список, который слушают: библиотека в
  порядке экрана / альбом / профиль / снимок порядка;
· якорь (player.anchorId) — ПОЗИЦИЯ В СПИСКЕ: последний сыгранный
  трек, который есть в контексте. Двигается за воспроизведением;
· очередь (player.queue) — ручные добавления: играются сразу за
  якорем и потребляются по мере проигрывания;
· queueTrail — сыгранные треки ВНЕ контекста («в обход»): после них
  воспроизведение возвращается в контекст за якорем.

ИЗМЕНЕНО (ПРОДОЛЖЕНИЕ ПОСЛЕ ОЧЕРЕДИ — ГЛАВНЫЙ ФИКС):
noteStart/noteTrack переносят якорь на ЛЮБОЙ сыгранный трек, который
есть в контексте, — включая трек, добавленный в очередь из конца
библиотеки. Прежде якорь оставался на месте запуска очереди, и после
неё играл трек, следующий за СТАРЫМ якорем (то есть за треком, который
был до очередного). Теперь: очередь закончилась → играет трек,
расположенный ПОСЛЕ последнего сыгранного, и список продолжается
оттуда. Возврат «назад» по списку тоже переносит якорь — навигация
остаётся зеркальной.

ПРАВИЛА ЗАПУСКА (noteStart):
1) передан source → этот список СТАНОВИТСЯ контекстом, якорь = трек
   (тап по строке библиотеки/альбома/профиля, «Слушать», shuffle);
2) трек из очереди → очередь потребляется до него включительно;
   есть в контексте → якорь переезжает на него, нет → «обход»;
3) трек из контекста (в т.ч. «назад»/«далее» и тап в шторке) →
   якорь переезжает на него, «обход» сбрасывается;
4) уже сыгранный «обход» → позиция не меняется (возврат по нему);
5) иначе (прямой deep-link / «Играть» в «Подробнее») → трек задаёт
   новый контекст: библиотека, если он в ней, иначе одиночный список.

НАВИГАЦИЯ (детерминированная, без «слепых» engine.next/prev):
· «далее» = следующий элемент последовательности;
· «назад» = ПРЕДЫДУЩИЙ ЭЛЕМЕНТ ПО ПОРЯДКУ (не история прослушивания);
· repeat=all замораживает якорь и очередь (петля крутится целиком,
  её порядок не меняется на ходу), окно движка циклическое.

shuffle закодирован В ПОРЯДКЕ контекста (сид), поэтому «далее» и
«назад» зеркальны, а фоновый автопереход идёт по тому же порядку.
============================================================ */
import store from '../../store.js';
import { toast } from '../modal.js';
import { t } from '../../utils/strings.js';
import * as qc from '../../services/queueContext.js';

const P = () => store.get().player;
const TRAIL_CAP = 24;

export function createQueueOps({ getEngine, playTrack, seek, queue }) {
  const ctxOf = () => qc.normalize(P().context || qc.LIBRARY_SOURCE);
  const ctxIds = ctx => qc.idsOf(ctx || ctxOf(), {
    shuffle: !!P().shuffle,
    seed: P().shuffleSeed || 0,
  });
  const liveCur = () => qc.liveId(P().currentId) || P().currentId;

  /* ---------- состояние контекста ---------- */
  function setContext(ctx, anchor) {
    const norm = qc.normalize(ctx);
    store.setPlayer({ context: norm, anchorId: anchor || null, queueTrail: [] });
    console.log('[Queue] список:', norm.kind, norm.name || norm.key || '', '· позиция', anchor);
  }

  /** Позиция в списке переезжает на сыгранный трек; «обход» сброшен. */
  function setAnchor(id) {
    const p = P();
    if (p.anchorId === id && !(p.queueTrail || []).length) return;
    store.setPlayer({ anchorId: id, queueTrail: [] });
    console.log('[Queue] позиция в списке →', id);
  }

  /** Трек вне контекста: запоминаем крюк, чтобы вернуться за якорем. */
  function pushTrail(id) {
    const p = P();
    const trail = p.queueTrail || [];
    if (trail.includes(id)) return;
    store.setPlayer({ queueTrail: [...trail, id].slice(-TRAIL_CAP) });
    console.log('[Queue] трек вне списка — после него возврат к позиции', p.anchorId);
  }

  /** Очередь потребляется ДО играющего включительно; сыгранное — в trail. */
  function consumeThrough(id) {
    const p = P();
    if (p.repeat === 'all') return false;      // повтор крутит очередь целиком
    const q = p.queue || [];
    const i = q.indexOf(id);
    if (i < 0) return false;
    const played = q.slice(0, i + 1);
    const rest = q.slice(i + 1);
    const trail = [...(p.queueTrail || []), ...played].slice(-TRAIL_CAP);
    store.setPlayer({ queue: rest, queueTrail: trail });
    console.log('[Queue] очередь сыграла до', id, '· далее осталось', rest.length);
    return true;
  }

  /** Контекст и якорь обязаны быть валидны (resume, битые id, рескан). */
  function ensureBasics(id) {
    const p = P();
    let ids = [];
    try { ids = ctxIds(); }
    catch (e) { console.warn('[Queue] контекст:', e && e.message); }
    if (!ids.length) {
      let lib = [];
      try { lib = ctxIds(qc.LIBRARY_SOURCE); } catch (_) { lib = []; }
      setContext(lib.includes(id) ? qc.LIBRARY_SOURCE : { kind: 'list', ids: [id], name: '' }, id);
      return;
    }
    if ((!p.anchorId || !ids.includes(p.anchorId)) && ids.includes(id)) setAnchor(id);
  }

  /** Книга учёта ПЕРЕД запуском трека (зовёт фасад playTrack). */
  function noteStart(id, source) {
    if (!id) return;
    if (source) { setContext(source, id); return; }
    const p = P();
    ensureBasics(id);
    if (p.repeat === 'all') return;            // петля заморожена
    if (id === p.currentId) return;            // reload того же трека
    if ((p.queue || []).includes(id)) consumeThrough(id);

    let ids = [];
    try { ids = ctxIds(); } catch (_) { ids = []; }
    /* КЛЮЧЕВОЕ: сыгранный трек есть в списке → позиция переезжает на
       него, и продолжение пойдёт со следующего ПОСЛЕ него. */
    if (ids.includes(id)) { setAnchor(id); return; }
    /* Возврат по уже сыгранному «обходу» — позиция прежняя. */
    if ((P().queueTrail || []).includes(id)) return;
    /* Трек вне списка и вне очереди: либо крюк из очереди (уже в
       trail выше), либо прямой запуск — тогда он задаёт новый список. */
    let lib = [];
    try { lib = ctxIds(qc.LIBRARY_SOURCE); } catch (_) { lib = []; }
    setContext(lib.includes(id) ? qc.LIBRARY_SOURCE : { kind: 'list', ids: [id], name: '' }, id);
  }

  /** Книга учёта при переходе САМОГО натива (фон/локскрин/гарнитура). */
  function noteTrack(id) { return noteStart(id, null); }

  /* ---------- что заиграет следующим (футер шторки) ---------- */
  function continuation() {
    const p = P();
    const seq = queue.sequence();
    if (!seq.length) return null;
    const i = seq.indexOf(liveCur());
    let nid = i >= 0 ? seq[i + 1] : seq[0];
    if (!nid && p.repeat === 'all') nid = seq[0];
    if (!nid) return null;
    const tr = store.findTrack(nid);
    if (!tr) return null;
    const inQueue = (p.queue || []).includes(nid);
    const ctx = ctxOf();
    return {
      id: nid,
      track: tr,
      source: ctx,
      label: inQueue ? t('player.queue') : qc.label(ctx),
    };
  }

  /* ---------- явный запуск списка ---------- */
  function setQueue(ids, startId, source) {
    const list = [...new Set((ids || []).filter(Boolean))];
    if (!list.length) return;
    const src = source || { kind: 'list', ids: list, name: '' };
    const id = startId && list.includes(startId) ? startId : list[0];
    playTrack(id, { autoplay: true, source: src });
  }

  function playNow(id, source) {
    if (!id) return;
    playTrack(id, { autoplay: true, source: source || null });
  }

  /* ---------- ручная очередь ---------- */
  function addToQueue(id, source) {
    if (!id) return;
    const p = P();
    if (p.currentId === id || (p.queue || []).includes(id)) {
      toast(t('queue.already'), 'info', 2000);
      return;
    }
    store.setPlayer({ queue: [...(p.queue || []), id] });
    if (!p.currentId) {
      playTrack(id, { autoplay: true, source: source || null });
      toast(t('queue.started'), 'success');
    } else {
      queue.sync(true);
      toast(t('queue.added'), 'success');
    }
  }

  /** Массовое добавление: один store-патч, одна синхронизация. */
  function addManyToQueue(rawIds, source) {
    const list = [...new Set((rawIds || []).filter(Boolean))];
    if (!list.length) return 0;
    const p = P();
    const q = p.queue || [];
    const fresh = list.filter(id => !q.includes(id) && id !== p.currentId && store.findTrack(id));
    if (!fresh.length) return 0;
    store.setPlayer({ queue: [...q, ...fresh] });
    if (!p.currentId) playTrack(fresh[0], { autoplay: true, source: source || null });
    else queue.sync(true);
    console.log('[Queue] массовое добавление:', fresh.length, 'треков');
    return fresh.length;
  }

  function playNext(id, source) {
    if (!id) return;
    const p = P();
    if (!p.currentId) { addToQueue(id, source); return; }
    const q = (p.queue || []).filter(x => x !== id);
    q.unshift(id);
    store.setPlayer({ queue: q });
    queue.sync(true);
    toast(t('toast.queueNext'), 'success');
  }

  /* ---------- правки очереди из шторки ---------- */
  function removeFromQueue(id) {
    const p = P();
    const q = p.queue || [];
    const trail = p.queueTrail || [];
    if (!q.includes(id) && !trail.includes(id)) return false;
    store.setPlayer({
      queue: q.filter(x => x !== id),
      /* Играющий «обход» — это текущая позиция: его не стираем. */
      queueTrail: trail.filter(x => x !== id || x === p.currentId),
    });
    if (p.currentId === id) queue.replace(p.position || 0, !!p.playing);
    else queue.sync(true);
    return true;
  }

  function moveInQueue(from, to) {
    const p = P();
    const q = (p.queue || []).slice();
    if (from === to || from < 0 || to < 0 || from >= q.length || to >= q.length) return false;
    const [x] = q.splice(from, 1);
    q.splice(to, 0, x);
    store.setPlayer({ queue: q });
    if (p.currentId) queue.replace(p.position || 0, !!p.playing);
    else queue.sync(true);
    return true;
  }

  function clearQueue() {
    const p = P();
    /* Позиция играющего трека вне списка сохраняется, иначе очищенная
       очередь уронила бы продолжение в начало контекста. */
    const keep = (p.queueTrail || []).includes(p.currentId) ? [p.currentId] : [];
    store.setPlayer({ queue: [], queueTrail: keep });
    if (p.currentId) queue.replace(p.position || 0, !!p.playing);
    else queue.reset();
  }

  function snapshot() {
    const p = P();
    return {
      queue: (p.queue || []).slice(),
      queueTrail: (p.queueTrail || []).slice(),
      context: p.context ? { ...p.context } : null,
      anchorId: p.anchorId || null,
      currentId: p.currentId,
    };
  }

  function restore(snap) {
    if (!snap) return;
    store.setPlayer({
      queue: (snap.queue || []).slice(),
      queueTrail: (snap.queueTrail || []).slice(),
      context: snap.context ? { ...snap.context } : null,
      anchorId: snap.anchorId || null,
    });
    queue.sync(true);
  }

  function syncQueue() { queue.sync(true); }

  /* ---------- навигация по последовательности ---------- */
  function next(auto = false) {
    const p = P();
    const seq = queue.sequence();
    const i = seq.indexOf(liveCur());
    let idx = -1;
    if (i >= 0 && i + 1 < seq.length) idx = i + 1;
    else if (seq.length && (i < 0 || p.repeat === 'all')) idx = 0;
    if (idx >= 0 && seq[idx]) {
      /* playTrack сам решит: бесшовный seek внутри доставленного окна
         либо пересборка с центром на цели. Молчаливых no-op нет. */
      playTrack(seq[idx], { autoplay: true });
      return;
    }
    const engine = getEngine();
    try { engine.pause(); } catch (_) { /* noop */ }
    store.setPlayer({ playing: false });
    console.log('[Queue] конец списка и очереди — воспроизведение остановлено');
  }

  function prev() {
    const p = P();
    const seq = queue.sequence();
    const i = seq.indexOf(liveCur());
    let target = i > 0 ? seq[i - 1] : null;
    if (!target && p.repeat === 'all' && seq.length > 1) target = seq[seq.length - 1];
    if (target) {
      console.log('[Queue] назад по порядку →', target);
      playTrack(target, { autoplay: true, position: 0 });
      return;
    }
    /* Предыдущего трека нет (первый в списке) — честный рестарт. */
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
    continuation, next, prev, onEnded,
    noteStart, noteTrack, consumeThrough,
  };
}

export default { createQueueOps };