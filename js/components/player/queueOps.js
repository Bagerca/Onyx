// js/components/player/queueOps.js
/* ============================================================
ONYX · Операции очереди воспроизведения.
Выделено из components/player.js (рефакторинг, партия C · шов 1):
фасад держал выбор движка, политику восстановления, громкость,
транспорт И очередь в одном файле. Здесь ТОЛЬКО очередь:
setQueue / addToQueue / playNext / clearQueue / syncQueue /
next / prev / onEnded (+ приватный nextIndex).
ЗАВИСИМОСТИ ИНЪЕКТИРУЮТСЯ (паттерн player/queueSync.js):
· getEngine() — текущий движок (фасад меняет h5→native в init,
  поэтому берём в момент вызова, а не замыкаем ссылку);
· playTrack(id, opts) — загрузка/воспроизведение (фасад);
· seek(sec) — перемотка (фасад, транспорт);
· queue — инстанс queueSync (владелец сигнатуры нативной очереди).
ПОВЕДЕНИЕ 1:1, ДОСЛОВНО:
· next/prev в queueMode deleгируют нативу (seekNext/seekPrevious),
  в html5 — считают индекс по shuffle/repeat;
· prev при position>3 или пустой очереди → seek(0);
· onEnded: repeat-one → seek(0)+play, иначе next(true);
· addToQueue/playNext/clearQueue пишут Store и зовут queue.sync
  (force только у clearQueue/syncQueue);
· тосты queueAdded/queueNext прежние.
Инварианты НЕ тронуты: шторм AbortError и resume-до-первого-await
живут в фасаде (playTrack/init), сигнатура очереди — в queueSync.
Обратных импортов фасада нет — циклов не возникает.
============================================================ */
import store from '../../store.js';
import { toast } from '../modal.js';
import { t } from '../../utils/strings.js';

const P = () => store.get().player;

/**
* @param {Object} deps
* @param {()=>Object} deps.getEngine
* @param {(id:string, opts?:Object)=>Promise} deps.playTrack
* @param {(sec:number)=>void} deps.seek
* @param {{sync:(force?:boolean)=>void}} deps.queue
*/
export function createQueueOps({ getEngine, playTrack, seek, queue }) {
  function nextIndex(auto) {
    const { queue: q, currentId, shuffle, repeat } = P();
    if (!q.length) return null;
    if (shuffle && q.length > 1) { let i; do { i = Math.floor(Math.random() * q.length); } while (q[i] === currentId); return i; }
    const i = q.indexOf(currentId);
    if (i + 1 < q.length) return i + 1;
    if (repeat === 'all' || !auto) return 0;
    return null;
  }

  function setQueue(ids, startId) {
    store.setPlayer({ queue: ids.slice() });
    if (startId) playTrack(startId);
    else queue.sync();
  }

  function addToQueue(id) {
    if (P().queue.includes(id)) return;
    store.setPlayer({ queue: [...P().queue, id] });
    queue.sync();
    toast(t('toast.queueAdded'), 'success');
  }

  function playNext(id) {
    const q = P().queue.filter(x => x !== id);
    q.splice(q.indexOf(P().currentId) + 1, 0, id);
    store.setPlayer({ queue: q });
    queue.sync();
    toast(t('toast.queueNext'), 'success');
  }

  function clearQueue() {
    store.setPlayer({ queue: P().currentId ? [P().currentId] : [] });
    queue.sync(true);
  }

  /** Принудительная синхронизация нативной очереди (force updateQueue). */
  function syncQueue() { queue.sync(true); }

  function next(auto = false) {
    const engine = getEngine();
    if (engine.queueMode) { engine.next().catch(() => {}); return; }
    const i = nextIndex(auto);
    if (i == null) { engine.pause(); store.setPlayer({ playing: false }); return; }
    playTrack(P().queue[i]);
  }

  function prev() {
    const engine = getEngine();
    const { queue: q, currentId, position } = P();
    if (position > 3 || !q.length) { seek(0); return; }
    if (engine.queueMode) { engine.prev().catch(() => {}); return; }
    const i = q.indexOf(currentId);
    playTrack(q[(i - 1 + q.length) % q.length]);
  }

  function onEnded() {
    const engine = getEngine();
    if (P().repeat === 'one') { seek(0); engine.play(); return; }
    next(true);
  }

  return { setQueue, addToQueue, playNext, clearQueue, syncQueue, next, prev, onEnded };
}

export default { createQueueOps };