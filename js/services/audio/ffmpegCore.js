// js/services/audio/ffmpegCore.js
/* ============================================================
ONYX · Ядро FFmpeg (wasm, single-thread) — v5.
v3: обёртка и ядро ищутся НЕЗАВИСИМО (npm run vendor кладёт их
в js/vendor/ffmpeg и assets/ffmpeg — единственная раскладка,
доезжающая до APK через build-web).
v4: настоящая отмена (эпоха + мгновенный разрыв гонки, мёртвый
воркер больше не вешает очередь на deleteFile).
v5: ТИХИЙ PREFLIGHT.
· порядок баз — сначала раскладка npm run vendor, потом корень;
· база проверяется ОДНИМ индикатором (index.js / ffmpeg-core.js),
  остальные файлы трогаем только если индикатор на месте;
· все пробы — HEAD (GET только при 405/501), тела не качаем;
· удачная раскладка запоминается в localStorage и на следующем
  старте подтверждается двумя запросами.
Итог: в рабочей раскладке — ноль 404 в консоли вместо трёх.
Контракт прежний: run() НЕ бросает, а возвращает
{ok:true,bytes,ms} | {ok:false,reason,detail}.
============================================================ */
import { audit } from '../../utils/audit.js';

export const MAX_BYTES = 96 * 1024 * 1024;
const LOAD_TIMEOUT_MS = 30000;
const EXEC_TIMEOUT_MS = 180000;
const STALL_MS = 25000;
const IDLE_UNLOAD_MS = 30000;
const PROGRESS_THROTTLE_MS = 80;
const DELETE_TIMEOUT_MS = 2000;
const LAYOUT_KEY = 'onyx.ffmpeg.layout';

const WRAPPER_INDICATOR = 'index.js';
const WRAPPER_REST = ['classes.js', 'const.js', 'errors.js', 'utils.js', 'types.js', 'worker.js'];
const CORE_INDICATOR = 'ffmpeg-core.js';
const CORE_REST = ['ffmpeg-core.wasm'];

/* Порядок = приоритет. Первая раскладка — та, что делает npm run vendor. */
const WRAPPER_BASES = [
  new URL('../../vendor/ffmpeg/', import.meta.url),     // js/vendor/ffmpeg
  new URL('../../../vendor/ffmpeg/', import.meta.url),  // <корень>/vendor/ffmpeg
];
const CORE_BASES = [
  new URL('../../../assets/ffmpeg/', import.meta.url),  // assets/ffmpeg
  new URL('../../vendor/ffmpeg/', import.meta.url),
  new URL('../../../vendor/ffmpeg/', import.meta.url),
];

const CRASHISH = /terminate|RuntimeError|memory access out of bounds|abort|ffmpegStalled|ffmpegExecTimeout/i;

let ff = null;
let loading = null;
let layout = null;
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

/* HEAD-first: existence-проба без скачивания тела. */
async function probe(url) {
  try {
    const h = await fetch(url, { method: 'HEAD', cache: 'force-cache' });
    if (h.ok) return true;
    if (h.status !== 405 && h.status !== 501) return false;
  } catch (_) { /* сервер без HEAD — пробуем GET */ }
  try {
    const r = await fetch(url, { cache: 'force-cache' });
    if (r.ok) {
      try { if (r.body) r.body.cancel(); } catch (_) { /* noop */ }
      return true;
    }
  } catch (_) { /* noop */ }
  return false;
}

function readLayoutHint() {
  try {
    const v = JSON.parse(localStorage.getItem(LAYOUT_KEY));
    if (v && typeof v.wrapper === 'string' && typeof v.core === 'string') return v;
  } catch (_) { /* noop */ }
  return null;
}

function saveLayoutHint(l) {
  try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(l)); } catch (_) { /* noop */ }
}

/** База годна, если на месте индикатор и все остальные файлы. */
async function checkBase(href, indicator, rest, report) {
  if (!(await probe(href + indicator))) {
    console.debug('[FF] базы нет:', href);
    return false;
  }
  const missing = [];
  for (const name of rest) {
    if (!(await probe(href + name))) missing.push(name);
  }
  if (missing.length) {
    report.push(href + ' → нет ' + missing.join(', '));
    console.debug('[FF] база неполная:', href, missing.join(', '));
    return false;
  }
  return true;
}

async function pickLayout() {
  if (layout) return layout;

  /* Быстрый путь: подтверждённая раскладка из прошлой сессии. */
  const hint = readLayoutHint();
  if (hint) {
    const [w, c] = await Promise.all([
      probe(hint.wrapper + WRAPPER_INDICATOR),
      probe(hint.core + CORE_INDICATOR),
    ]);
    if (w && c) {
      layout = { wrapper: hint.wrapper, core: hint.core };
      console.log('[FF] раскладка из памяти:', layout.wrapper, '·', layout.core);
      return layout;
    }
    console.debug('[FF] сохранённая раскладка устарела — ищу заново');
  }

  const report = [];
  let wrapper = null;
  for (const base of WRAPPER_BASES) {
    if (await checkBase(base.href, WRAPPER_INDICATOR, WRAPPER_REST, report)) { wrapper = base.href; break; }
  }

  let core = null;
  if (wrapper) {
    const candidates = [wrapper];
    for (const u of CORE_BASES) if (!candidates.includes(u.href)) candidates.push(u.href);
    for (const href of candidates) {
      if (await checkBase(href, CORE_INDICATOR, CORE_REST, report)) { core = href; break; }
    }
  }

  if (!wrapper || !core) {
    const detail = report.join(' | ') || 'ни одна база не найдена';
    console.error('[FF] FFmpeg-ассеты не найдены. Выполни: npm run vendor, затем npm run build:web');
    try { audit('ffmpeg.assets.missing', { report }); } catch (_) { /* noop */ }
    const e = new Error('ffmpegAssetsMissing');
    e.reason = 'ffmpegAssetsMissing';
    e.detail = detail;
    throw e;
  }

  layout = { wrapper, core };
  saveLayoutHint(layout);
  console.log('[FF] обёртка:', wrapper, '· ядро:', core);
  return layout;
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
  ff = null; // layout остаётся — preflight не повторяем
  if (inst) { try { inst.terminate(); } catch (_) { /* noop */ } }
}

export function isReady() { return !!ff; }

// TODO: Future Enhancement — multi-thread core при crossOriginIsolation.
export default { run, ensure, cancel, isBusy, isReady, unload, MAX_BYTES };