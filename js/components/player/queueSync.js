// js/components/player/queueSync.js
/* ============================================================
ONYX · Порядок воспроизведения — ЕДИНЫЙ владелец последовательности.
ОДНА ЛОГИКА ВМЕСТО ДВУХ. Последовательность, из которой берётся
«далее», «назад», окно нативного плеера и футер шторки:
[ контекст ДО якоря ] + [ сыгранные «в обход» ] + [ очередь ] + [ контекст ПОСЛЕ якоря ]

· якорь (anchorId) — ПОЗИЦИЯ В СПИСКЕ: последний сыгранный трек,
  который есть в контексте. Он ДВИГАЕТСЯ за воспроизведением;
· очередь (p.queue) — ручные добавления, вынуты из порядка контекста
  и вставлены сразу за якорем;
· queueTrail — сыгранные треки ВНЕ контекста: после них возврат.

НАТИВНОЕ ОКНО: весь список (5000 треков) через мост не гоняем —
движок получает окно BEHIND…AHEAD вокруг текущего. Media3 сам
переключает треки внутри окна при замороженном WebView, а на каждом
событии 'track' окно перецентрируется. repeat=all делает окно
циклическим; наличие BEHIND даёт рабочую кнопку «назад» на локскрине.

ИЗМЕНЕНО (УРОВЕНЬ D — ГРОМКОСТЬ В ФОНЕ):
payload каждого элемента несёт АДДИТИВНЫЕ поля нормализации:
· gain  — ослабление 0…1 (min(gain,1));
· boost — усиление в миллибелах (gain>1 → 20·log10(gain)·100).
Натив применяет их САМ в момент перехода, поэтому автопереход при
выключенном экране (JS не исполняется) звучит с правильным уровнем.
Значения берутся из RAM нормализации (describe — без декода и без
накрутки счётчиков hits/misses); неизвестный уровень → gain 1.
sigOf ВКЛЮЧАЕТ эти значения: когда анализ доезжает, sync() видит
новую сигнатуру и переотправляет окно без перезапуска трека —
уровень текущего трека обновляется сразу.
Выключенная нормализация даёт gain 1 / boost 0 для всех элементов.

Контракт прежний: sequence/windowFor/windowAt/engineIds/payload/
sigOf/sync/replace/deliveredIndex/delivered/remember/reset/isCurrent.
============================================================ */
import store from '../../store.js';
import * as qc from '../../services/queueContext.js';
import normalization from '../../services/normalizationService.js';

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

/**
 * Нормализация элемента для натива: ослабление отдельно от усиления.
 * describe() читает только RAM — дёшево и без побочных счётчиков.
 */
function loudnessOf(id) {
  const s = store.get().settings;
  if (!s.normalize) return { gain: 1, boost: 0 };
  const g = normalization.describe(id, s.normalizeTarget).gain;
  const cut = Math.min(1, g);
  const boost = g > 1 ? Math.round(20 * Math.log10(g) * 100) : 0;
  return { gain: Number(cut.toFixed(4)), boost };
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
       оставил бы их на старом месте списка. */
    const detour = new Set([...trail, ...q]);
    const headRaw = ai >= 0 ? ctxIds.slice(0, ai + 1) : (anchor ? [anchor] : []);
    const head = headRaw.filter(id => id === anchor || !detour.has(id));
    const restRaw = ai >= 0 ? ctxIds.slice(ai + 1) : ctxIds;
    const tail = restRaw.filter(id => !detour.has(id));
    const seq = dedupe([...head, ...trail, ...q, ...tail]);

    /* Страховка: текущий трек обязан быть в списке. */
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
      const l = loudnessOf(id);
      out.push({
        id: tr.id,
        uri: tr.uri || tr.path || '',
        title: tr.title || tr.name || '',
        artist: tr.artist || '',
        album: tr.album || '',
        /* Аддитивно: натив применит сам на переходе (уровень D). */
        gain: l.gain,
        boost: l.boost,
      });
    }
    return out;
  }

  /** Сигнатура окна: состав И уровни громкости его элементов. */
  function sigOf(ids) {
    const levels = ids.map(id => {
      const l = loudnessOf(id);
      return l.gain.toFixed(3) + '/' + l.boost;
    }).join(',');
    return ids.length + ':' + ids.join(',') + '|' + levels;
  }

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