// js/services/audio/ffmpegCore.js
/* ============================================================
ONYX · Ядро FFmpeg (wasm, single-thread) — v5.1.
v3: обёртка и ядро ищутся НЕЗАВИСИМО (npm run vendor кладёт их
в js/vendor/ffmpeg и assets/ffmpeg — единственная раскладка,
доезжающая до APK через build-web).
v4: настоящая отмена (эпоха + мгновенный разрыв гонки, мёртвый
воркер больше не вешает очередь на deleteFile).
v5: тихий preflight (HEAD-пробы, индикаторы, hint в localStorage).
ИЗМЕНЕНО (v5.1, рефакторинг, партия A): ВЕСЬ preflight переехал
в audio/ffmpegLayout.js — bases/индикаторы/probe/hint/pickLayout
и кэш раскладки живут там. Здесь осталось исполнение: очередь,
ensure/attempt, watchdog, отмена, idle-unload. ensure() зовёт
pickLayout() из соседнего модуля; кэш раскладки переживает
unload() автоматически (модуль-синглтон), поведение 1:1.
Контракт прежний: run() НЕ бросает, а возвращает
{ok:true,bytes,ms} | {ok:false,reason,detail}.
============================================================ */
import { audit } from '../../utils/audit.js';
import { pickLayout } from './ffmpegLayout.js';

export const MAX_BYTES = 96 * 1024 * 1024;
const LOAD_TIMEOUT_MS = 30000;
const EXEC_TIMEOUT_MS = 180000;
const STALL_MS = 25000;
const IDLE_UNLOAD_MS = 30000;
const PROGRESS_THROTTLE_MS = 80;
const DELETE_TIMEOUT_MS = 2000;

const CRASHISH = /terminate|RuntimeError|memory access out of bounds|abort|ffmpegStalled|ffmpegExecTimeout/i;

let ff = null;
let loading = null;
let jobs = 0;
let idleTimer = 0;
let queue = Promise.resolve();
let lastLogAt = 0;
let active = null;
let cancelEpoch = 0;

const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

function enqueue(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

function withTimeout(promise, ms, reason) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const e = new Error(reason);
      e.reason = reason;
      reject(e);
    }, ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); }
    );
  });
}

export function ensure() {
  if (ff) return Promise.resolve(ff);
  if (loading) return loading;
  loading = (async () => {
    const t0 = performance.now();
    const { wrapper, core } = await pickLayout();
    const mod = await import(wrapper + 'index.js');
    const FFmpeg = mod.FFmpeg || (mod.default && mod.default.FFmpeg);
    if (!FFmpeg) {
      const e = new Error('ffmpegClassMissing');
      e.reason = 'ffmpegClassMissing';
      throw e;
    }
    console.log('[FF] FFmpeg class загружен:', wrapper + 'index.js');
    const inst = new FFmpeg();
    inst.on('log', ({ type, message }) => {
      lastLogAt = performance.now();
      if (type === 'stderr' && /error|invalid|failed/i.test(String(message))) {
        console.warn('[FF:core]', message);
      }
    });
    try {
      await withTimeout(inst.load({
        classWorkerURL: wrapper + 'worker.js',
        coreURL: core + 'ffmpeg-core.js',
        wasmURL: core + 'ffmpeg-core.wasm',
      }), LOAD_TIMEOUT_MS, 'ffmpegLoadTimeout');
    } catch (e) {
      try { inst.terminate(); } catch (_) { /* noop */ }
      throw e;
    }
    ff = inst;
    const ms = Math.round(performance.now() - t0);
    console.log('[FF] ядро загружено за', ms, 'мс');
    try { audit('ffmpeg.load.ok', { ms, wrapper, core }); } catch (_) { /* noop */ }
    return ff;
  })();
  loading.catch((e) => {
    console.error('[FF] загрузка ядра не удалась:', e && (e.reason || e.message), e && e.detail ? '· ' + e.detail : '');
    try { audit('ffmpeg.load.fail', { reason: e && (e.reason || e.message) }); } catch (_) { /* noop */ }
  }).finally(() => { loading = null; });
  return loading;
}

/* Рвём гонку ДО terminate: иначе exec висит до своего таймаута. */
function kill(job, reason) {
  if (!job || job.done) return;
  job.done = true;
  try {
    const e = new Error(reason);
    e.reason = reason;
    job.reject(e);
  } catch (_) { /* noop */ }
  unload();
}

async function safeDelete(inst, name) {
  try {
    await withTimeout(inst.deleteFile(name), DELETE_TIMEOUT_MS, 'deleteTimeout');
  } catch (_) { /* файла нет или воркер мёртв — не страшно */ }
}

async function attempt({ inputs, args, outName, onProgress, retry, epoch }) {
  if (epoch !== cancelEpoch) return { ok: false, reason: 'cancelled' };
  let inst;
  try {
    inst = await ensure();
  } catch (e) {
    return { ok: false, reason: (e && e.reason) || 'ffmpegLoadFailed', detail: e && (e.detail || e.message) };
  }
  if (epoch !== cancelEpoch) return { ok: false, reason: 'cancelled' };

  const job = { inst, cancelled: false, done: false, reject: null };
  job.gate = new Promise((_, rej) => { job.reject = rej; });
  job.gate.catch(() => {}); // страховка от unhandledrejection вне гонки
  active = job;

  const written = [];
  let lastProgressAt = performance.now();
  let lastSent = 0;
  const progressHandler = ({ progress }) => {
    lastProgressAt = performance.now();
    if (!onProgress) return;
    const now = performance.now();
    if (now - lastSent < PROGRESS_THROTTLE_MS) return;
    lastSent = now;
    try { onProgress(clamp01(progress)); } catch (_) { /* noop */ }
  };
  inst.on('progress', progressHandler);

  const watchdog = setInterval(() => {
    if (job.cancelled || job.done) return;
    const silent = performance.now() - Math.max(lastProgressAt, lastLogAt);
    if (silent > STALL_MS) {
      console.warn('[FF] ядро молчит', Math.round(silent), 'мс — обрываю операцию');
      kill(job, 'ffmpegStalled');
    }
  }, 2000);

  const t0 = performance.now();
  try {
    for (const f of inputs) {
      if (job.cancelled || epoch !== cancelEpoch) return { ok: false, reason: 'cancelled' };
      await inst.writeFile(f.name, f.data);
      written.push(f.name);
    }
    written.push(outName);

    const code = await Promise.race([
      withTimeout(inst.exec(args), EXEC_TIMEOUT_MS, 'ffmpegExecTimeout'),
      job.gate,
    ]);
    if (job.cancelled || epoch !== cancelEpoch) return { ok: false, reason: 'cancelled' };
    if (code !== 0) {
      console.error('[FF] exec вернул код', code);
      return { ok: false, reason: 'ffmpegExit', detail: 'exit code ' + code };
    }
    const bytes = await inst.readFile(outName);
    if (!(bytes instanceof Uint8Array) || !bytes.length) {
      console.error('[FF] результат пуст:', outName);
      return { ok: false, reason: 'ffmpegEmpty', detail: outName };
    }
    if (onProgress) { try { onProgress(1); } catch (_) { /* noop */ } }
    const ms = Math.round(performance.now() - t0);
    console.log('[FF] exec ok:', outName, bytes.byteLength, 'Б,', ms, 'мс');
    return { ok: true, bytes, ms };
  } catch (e) {
    if (job.cancelled || epoch !== cancelEpoch) {
      console.log('[FF] операция отменена пользователем');
      return { ok: false, reason: 'cancelled' };
    }
    const msg = String((e && (e.reason || e.message)) || e);
    if (retry && CRASHISH.test(msg)) {
      console.warn('[FF] сбой ядра — пересоздаю и повторяю ОДИН раз:', msg);
      try { audit('ffmpeg.crash', { msg }); } catch (_) { /* noop */ }
      unload();
      return attempt({ inputs, args, outName, onProgress, retry: false, epoch });
    }
    console.error('[FF] exec не удался:', msg);
    return { ok: false, reason: CRASHISH.test(msg) ? 'ffmpegCrash' : msg, detail: msg };
  } finally {
    clearInterval(watchdog);
    try { inst.off('progress', progressHandler); } catch (_) { /* noop */ }
    if (active === job) active = null;
    job.done = true;
    // Чистим файлы ТОЛЬКО на живом воркере.
    if (ff === inst && !job.cancelled) {
      for (const name of written) await safeDelete(inst, name);
    }
  }
}

/**
 * Всегда объект результата, НИКОГДА не бросает:
 *   { ok:true, bytes:Uint8Array, ms } | { ok:false, reason, detail }
 */
export function run({ inputs, args, outName, onProgress }) {
  const total = inputs.reduce((s, f) => s + (f.data ? f.data.byteLength : 0), 0);
  if (total > MAX_BYTES) {
    console.warn('[FF] вход слишком большой:', total, 'Б > MAX_BYTES', MAX_BYTES);
    return Promise.resolve({ ok: false, reason: 'tooLarge', detail: total + ' B' });
  }
  const epoch = cancelEpoch;
  return enqueue(async () => {
    if (epoch !== cancelEpoch) {
      console.log('[FF] задача из очереди отменена до старта');
      return { ok: false, reason: 'cancelled' };
    }
    jobs++;
    cancelIdleUnload();
    try {
      return await attempt({ inputs, args, outName, onProgress, retry: true, epoch });
    } finally {
      jobs--;
      scheduleIdleUnload();
    }
  });
}

/** Отмена: рвёт текущую операцию и глушит ожидающие в очереди. */
export function cancel() {
  cancelEpoch++;
  const job = active;
  const had = !!job || jobs > 0;
  if (job) {
    job.cancelled = true;
    console.warn('[FF] cancel — обрываю текущую операцию');
    kill(job, 'cancelled');
  }
  try { audit('ffmpeg.cancel', { active: !!job, queued: jobs }); } catch (_) { /* noop */ }
  return had;
}

export function isBusy() { return jobs > 0; }

function cancelIdleUnload() {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = 0; }
}

function scheduleIdleUnload() {
  cancelIdleUnload();
  idleTimer = setTimeout(() => {
    idleTimer = 0;
    if (jobs === 0 && ff) {
      console.log('[FF] простой — освобождаю wasm-heap');
      unload();
    }
  }, IDLE_UNLOAD_MS);
}

export function unload() {
  cancelIdleUnload();
  const inst = ff;
  ff = null; // раскладка живёт в ffmpegLayout.js — preflight не повторяем
  if (inst) { try { inst.terminate(); } catch (_) { /* noop */ } }
}

export function isReady() { return !!ff; }

// TODO: Future Enhancement — multi-thread core при crossOriginIsolation.
export default { run, ensure, cancel, isBusy, isReady, unload, MAX_BYTES };