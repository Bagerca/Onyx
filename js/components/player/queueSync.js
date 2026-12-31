// js/components/player/queueSync.js
/* ============================================================
ONYX · Порядок воспроизведения — ЕДИНЫЙ владелец последовательности.

ОДНА ЛОГИКА ВМЕСТО ДВУХ. Последовательность, из которой берётся
«далее», «назад», окно нативного плеера и футер шторки:

  [ контекст ДО якоря ] + [ сыгранные «в обход» ] + [ очередь ] + [ контекст ПОСЛЕ якоря ]

· якорь (anchorId) — ПОЗИЦИЯ В СПИСКЕ: последний сыгранный трек,
  который есть в контексте. Он ДВИГАЕТСЯ за воспроизведением, а не
  остаётся на месте запуска;
· очередь (p.queue) — ручные добавления: они ВЫНУТЫ из порядка
  контекста и вставлены сразу за якорем, поэтому играют следующими
  и не теряются при дедупликации;
· queueTrail — сыгранные треки ВНЕ контекста (из другого списка):
  после них воспроизведение возвращается в контекст за якорем.

ИЗМЕНЕНО (ПРОДОЛЖЕНИЕ ПОСЛЕ ОЧЕРЕДИ — ГЛАВНЫЙ ФИКС):
якорь переезжает на ЛЮБОЙ сыгранный трек, который есть в контексте,
в том числе на добавленный в очередь из конца библиотеки. Прежде
якорь оставался на треке, с которого очередь запускалась, поэтому
после очереди библиотека продолжалась ОТ СТАРОГО МЕСТА (играет
трек после «предыдущего», а не после последнего сыгранного).
Теперь очередь — временный крюк: закончилась → играем следующий
трек ПОСЛЕ последнего сыгранного и дальше идём по порядку списка.

Когда очередь пуста, последовательность РАВНА порядку контекста
(якорь влияет только на место вставки очереди), поэтому «назад» из
середины библиотеки даёт трек выше, а «далее» — трек ниже. Возврат
назад по списку тоже двигает якорь: порядок остаётся зеркальным.

НАТИВНОЕ ОКНО: весь список (5000 треков) через мост не гоняем —
движок получает окно BEHIND…AHEAD вокруг текущего. Media3 сам
переключает треки внутри окна при замороженном WebView (экран
выключен), а на каждом событии 'track' окно перецентрируется
(updateQueue реконсилирует состав И порядок, играющий item жив).
Наличие BEHIND даёт рабочую кнопку «назад» на локскрине.
repeat=all делает окно ЦИКЛИЧЕСКИМ; якорь при этом заморожен
(queueOps) — порядок петли не должен меняться на ходу.

Контракт прежний: sequence/windowFor/windowAt/engineIds/payload/
sigOf/sync/replace/deliveredIndex/delivered/remember/reset/isCurrent.
============================================================ */
import store from '../../store.js';
import * as qc from '../../services/queueContext.js';

/* Сколько треков держим в нативном окне: вперёд ~2.5–4 ч автономии,
   назад — достаточно для локскрина и мгновенного «назад». */
const AHEAD = 40;
const BEHIND = 6;

const P = () => store.get().player;

function dedupe(ids) {
  const out = [];
  const seen = new Set();
  for (const id of (ids || [])) {
    if (id && !seen.has(id)) { seen.add(id); out.push(id); }
  }
  return out;
}

export function createQueueSync({ getEngine }) {
  let sig = null;
  let deliveredIds = [];

  /** Порядок контекста с учётом детерминированного shuffle-сида. */
  function contextIds() {
    const p = P();
    return qc.idsOf(p.context || qc.LIBRARY_SOURCE, {
      shuffle: !!p.shuffle,
      seed: p.shuffleSeed || 0,
    });
  }

  /** ПОЛНАЯ последовательность воспроизведения (живые id). */
  function sequence() {
    const p = P();
    let ctxIds = [];
    try { ctxIds = contextIds(); }
    catch (e) { console.warn('[QueueSync] контекст:', e && e.message); }

    const q = dedupe(qc.liveIds(p.queue || []));
    const trail = dedupe(qc.liveIds(p.queueTrail || []));
    const anchor = qc.liveId(p.anchorId);
    const ai = anchor ? ctxIds.indexOf(anchor) : -1;

    /* Очередь и «обход» ВЫНУТЫ из порядка контекста: иначе дедуп
       оставил бы их на старом месте списка, и ручная очередь
       потерялась бы при переезде якоря вперёд. */
    const detour = new Set([...trail, ...q]);
    const headRaw = ai >= 0 ? ctxIds.slice(0, ai + 1) : (anchor ? [anchor] : []);
    const head = headRaw.filter(id => id === anchor || !detour.has(id));
    const restRaw = ai >= 0 ? ctxIds.slice(ai + 1) : ctxIds;
    const tail = restRaw.filter(id => !detour.has(id));

    const seq = dedupe([...head, ...trail, ...q, ...tail]);
    /* Страховка: текущий трек обязан быть в списке, иначе навигация
       потеряет точку отсчёта (внешний патч Store / очистка очереди). */
    const cur = qc.liveId(p.currentId) || p.currentId;
    if (cur && !seq.includes(cur)) seq.unshift(cur);
    return seq;
  }

  /** Окно нативного списка вокруг индекса последовательности. */
  function windowAt(seq, index) {
    const n = seq.length;
    if (!n || index < 0) return { ids: [], index: -1 };
    if (P().repeat === 'all' && n > 1) {
      const count = Math.min(n, BEHIND + AHEAD + 1);
      const start = ((index - BEHIND) % n + n) % n;
      const ids = [];
      for (let k = 0; k < count; k++) ids.push(seq[(start + k) % n]);
      return { ids, index: (index - start + n) % n };
    }
    const from = Math.max(0, index - BEHIND);
    const to = Math.min(n, index + AHEAD + 1);
    return { ids: seq.slice(from, to), index: index - from };
  }

  /** Окно для конкретного трека (он станет текущим). */
  function windowFor(id) {
    const seq = sequence();
    const i = id ? seq.indexOf(id) : -1;
    if (i < 0) return { ids: id ? [id] : [], index: id ? 0 : -1 };
    return windowAt(seq, i);
  }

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

  /** Индекс трека в УЖЕ доставленном нативном списке (-1 — нет). */
  function deliveredIndex(id) {
    if (!id || !deliveredIds.length) return -1;
    return deliveredIds.indexOf(id);
  }

  /** Дешёвая синхронизация окна (перецентровка после перехода). */
  function sync(force = false) {
    const engine = getEngine();
    const cur = P().currentId;
    if (!engine || !engine.queueMode || !cur) return;
    const win = windowFor(cur);
    if (!win.ids.length) return;
    const next = sigOf(win.ids);
    if (!force && next === sig) return;
    remember(win.ids);
    console.log('[QueueSync] окно движка:', win.ids.length, 'треков · индекс', win.index,
      '· очередь', (P().queue || []).length);
    try { engine.updateQueue(payload(win.ids)); }
    catch (e) { console.warn('[QueueSync] updateQueue:', e && e.message); }
  }

  /** Полная пересборка окна: позиция и play/pause сохраняются. */
  function replace(position = 0, autoplay = true) {
    const engine = getEngine();
    if (!engine || !engine.queueMode) return;
    const cur = P().currentId;
    if (!cur) return;
    const win = windowFor(cur);
    if (!win.ids.length || win.index < 0) return;
    remember(win.ids);
    try {
      engine.setQueue(payload(win.ids), win.index, position, autoplay)
        .catch(e => console.warn('[QueueSync] replace:', e && e.message));
    } catch (e) { console.warn('[QueueSync] replace:', e && e.message); }
  }

  function remember(ids) {
    deliveredIds = (ids || []).slice();
    sig = sigOf(deliveredIds);
  }

  function reset() { deliveredIds = []; sig = null; }

  return {
    sequence,
    windowFor,
    windowAt: index => windowAt(sequence(), index),
    engineIds: () => windowFor(P().currentId).ids,
    payload,
    sigOf,
    sync,
    replace,
    deliveredIndex,
    delivered: () => deliveredIds.slice(),
    remember,
    reset,
    isCurrent: s => s === sig,
  };
}

export default { createQueueSync };