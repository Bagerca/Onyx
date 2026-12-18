// js/services/renameService.js
/* ============================================================
ONYX · Массовая нормализация имён файлов («Исполнитель — Название.ext»).
Разовая акция для папок со смешанным стилем имён: приводим имена
к канону редактора (utils/trackFileName.js — единый источник
правила, логика имени здесь НЕ дублируется).
Гарантии:
· идемпотентность: уже канонические имена пропускаются, повторный
  запуск находит 0 кандидатов — флаг «одноразки» не нужен;
· ЗАЩИТА ОТ ПЕРЕЗАПИСИ: целевой путь занят другим треком или два
  трека претендуют на одно имя → оба пропускаются с отчётом
  (web-ветка rename пишет с create:true — без guard'а чужой файл
  был бы молча перезаписан). Сравнение путей — без учёта регистра,
  чтобы не задеть case-insensitive файловые системы;
· web + смена ТОЛЬКО регистра пропущена: там create+removeEntry
  удалили бы сам файл; на native (SAF) такой rename разрешён;
· последовательно, per-track мьютекс (utils/locks.js) — не гоняемся
  с редактором/триммером; свежий трек из Store перед каждым шагом,
  имя пересчитывается (теги могли поменять пока ждали);
· отмена между файлами (каждый rename атомарен); ошибки копятся
  в отчёт; системные отказы (needRescan / renameUnsupported /
  nativeMissing) прерывают цикл сразу — дальше всё равно не выйдет;
· плеер: переименован ТЕКУЩИЙ трек → player.reloadCurrent()
  (позиция и play/pause сохраняются, сигнатура очереди сбрасывается,
  Media3 получает новые URI всей очереди); задеты только другие
  члены очереди → player.syncQueue() (force updateQueue без
  перезапуска текущего трека);
· перенос id в Store/IndexedDB/коллекциях делает сам
  fileService.rename — здесь он НЕ дублируется;
· ключи обложек не трогаем: coverKey — строка, блоб читается по ней
  же после переименования (как и в текущем редакторе).
============================================================ */
import store from '../store.js';
import fileService from './fileService.js';
import player from '../components/player.js';
import { fileNameForTrack } from '../utils/trackFileName.js';
import { withLock } from '../utils/locks.js';
import { sleep } from '../utils/helpers.js';
import { audit } from '../utils/audit.js';

const lower = p => String(p || '').toLowerCase();

function dirOf(path) {
  const p = String(path || '');
  return p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
}

function targetPath(track, name) {
  const dir = dirOf(track.path);
  return dir ? dir + '/' + name : name;
}

/* Отказы, при которых продолжать цикл бессмысленно: сломан доступ. */
const SYSTEMIC = new Set(['needRescan', 'renameUnsupported', 'nativeMissing']);

/**
 * План переименования по текущей библиотеке.
 * @returns {{items:Array<{id,from,to}>, conflicts:Array, same:number, total:number}}
 * items — что переименовывать; conflicts — пропуски (занято/дубли/регистр);
 * same — уже канонические; total — всего треков.
 */
export function buildPlan() {
  const tracks = store.get().library.tracks || [];
  const occupied = new Map();               // lower(path) → id владельца
  for (const tr of tracks) occupied.set(lower(tr.path), tr.id);

  const claims = [];
  const conflicts = [];
  const targetCount = new Map();            // lower(target) → число претендентов
  let same = 0;

  for (const tr of tracks) {
    let to;
    try { to = fileNameForTrack(tr); }
    catch (e) {
      console.warn('[Rename] имя не собрано:', tr.name, e && e.message);
      conflicts.push({ id: tr.id, from: tr.name, to: '', reason: 'compose' });
      continue;
    }
    if (to === tr.name) { same++; continue; }

    const tl = lower(targetPath(tr, to));
    const owner = occupied.get(tl);
    if (owner && owner !== tr.id) {
      conflicts.push({ id: tr.id, from: tr.name, to, reason: 'occupied' });
      continue;
    }
    /* Смена только регистра: на web create+removeEntry убьёт файл. */
    if (tr.source === 'web' && tl === lower(tr.path)) {
      conflicts.push({ id: tr.id, from: tr.name, to, reason: 'caseWeb' });
      continue;
    }
    claims.push({ tr, to, tl });
    targetCount.set(tl, (targetCount.get(tl) || 0) + 1);
  }

  const items = [];
  for (const c of claims) {
    if ((targetCount.get(c.tl) || 0) > 1) {
      /* Два трека в одно имя — пропускаем ОБА, ничего не перезаписываем. */
      conflicts.push({ id: c.tr.id, from: c.tr.name, to: c.to, reason: 'duplicate' });
      continue;
    }
    items.push({ id: c.tr.id, from: c.tr.name, to: c.to });
  }

  console.log(`[Rename] план: ${items.length} к переименованию, ${same} уже канон, ${conflicts.length} пропуск (из ${tracks.length})`);
  if (conflicts.length) console.warn('[Rename] пропуски (конфликты имён):', conflicts);
  return { items, conflicts, same, total: tracks.length };
}

/**
 * Исполнение плана. Последовательно, с отменой между файлами.
 * @param {Object} plan — результат buildPlan()
 * @param {{onProgress?:Function, isCancelled?:Function}} hooks
 *   onProgress({done,total,name}); isCancelled() → true = стоп.
 * @returns {{ok,renamed,failed,skipped,cancelled,aborted,total,ms}}
 */
export async function run(plan, hooks = {}) {
  const onProgress = typeof hooks.onProgress === 'function' ? hooks.onProgress : () => {};
  const isCancelled = typeof hooks.isCancelled === 'function' ? hooks.isCancelled : () => false;
  const items = (plan && plan.items) || [];
  const total = items.length;
  const t0 = performance.now();

  let done = 0, renamed = 0, failed = 0, skipped = 0;
  let cancelled = false, aborted = null;
  let currentRenamed = false, queueTouched = false;

  /* Живой реестр занятых путей: наши rename освобождают старые и
     занимают целевые — конфликты, появившиеся по ходу, ловятся. */
  const occupied = new Set((store.get().library.tracks || []).map(tr => lower(tr.path)));

  const report = name => {
    try { onProgress({ done, total, name: name || '' }); }
    catch (e) { console.warn('[Rename] onProgress', e && e.message); }
  };

  audit('rename.bulk.start', { planned: total, conflicts: ((plan && plan.conflicts) || []).length });
  console.log('[Rename] старт массовой нормализации:', total, 'файлов');
  report('');

  for (const item of items) {
    if (isCancelled()) { cancelled = true; console.log('[Rename] отмена по запросу'); break; }

    const fresh = store.findTrack(item.id);
    if (!fresh) {
      skipped++; done++; report(item.from);
      console.log('[Rename] трек исчез из библиотеки, пропуск:', item.from);
      continue;
    }

    /* Теги могли поменять пока ждали — пересчитываем цель заново. */
    let to;
    try { to = fileNameForTrack(fresh); } catch (_) { to = item.to; }
    if (to === fresh.name) { skipped++; done++; report(to); continue; }

    const tl = lower(targetPath(fresh, to));
    if (occupied.has(tl) && tl !== lower(fresh.path)) {
      skipped++; done++; report(to);
      console.warn('[Rename] цель занята другим треком, пропуск:', fresh.name, '→', to);
      continue;
    }
    if (fresh.source === 'web' && tl === lower(fresh.path)) {
      skipped++; done++; report(to);
      console.log('[Rename] web: смена только регистра пропущена:', fresh.name);
      continue;
    }

    const wasCurrent = store.get().player.currentId === fresh.id;
    const inQueue = (store.get().player.queue || []).includes(fresh.id);
    const oldPathL = lower(fresh.path);

    try {
      await withLock(fresh.id, () => fileService.rename(fresh, to));
      occupied.delete(oldPathL);
      occupied.add(tl);
      renamed++;
      /* Мёртвые blob-URL старого id не должны дожить до следующего play. */
      player.invalidateTrackUrl(fresh.id);
      if (wasCurrent) currentRenamed = true;
      if (inQueue) queueTouched = true;
      console.log('[Rename] ✓', item.from, '→', to);
    } catch (e) {
      failed++;
      const code = String((e && (e.code || e.reason)) || (e && e.message) || e);
      console.warn('[Rename] отказ:', fresh.name, code);
      if (SYSTEMIC.has(code)) aborted = code;
    }

    done++;
    report(to);
    if (aborted) { console.error('[Rename] системный отказ, цикл прерван:', aborted); break; }
    await sleep(0); // уступаем кадр — UI (прогресс/список) дышит
  }

  /* Плеер: текущий трек переименован → полный reload (сброс сигнатуры
     нативной очереди + новые URI всего списка, позиция сохраняется).
     Иначе, если задеты только будущие члены очереди → force updateQueue. */
  try {
    if (currentRenamed) {
      await player.reloadCurrent();
    } else if (queueTouched && typeof player.syncQueue === 'function') {
      player.syncQueue();
    }
  } catch (e) { console.warn('[Rename] синхронизация плеера:', e && e.message); }

  const ms = Math.round(performance.now() - t0);
  audit('rename.bulk.done', { renamed, failed, skipped, cancelled: cancelled || undefined, aborted: aborted || undefined, ms });
  console.log(`[Rename] итог: переименовано ${renamed}, ошибок ${failed}, пропущено ${skipped}` +
    (cancelled ? ', отменено' : '') + (aborted ? ', прервано: ' + aborted : '') + `, ${ms} мс`);

  return { ok: !aborted, renamed, failed, skipped, cancelled, aborted, total, ms };
}

// TODO: Future Enhancement — журнал обратных переименований (undo пачкой)
// и опциональные авто-суффиксы «(2)» при коллизиях вместо пропуска.
export default { buildPlan, run };