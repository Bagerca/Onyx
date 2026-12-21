// js/services/audio/ffmpegLayout.js
/* ============================================================
ONYX · Тихий preflight раскладки FFmpeg-ассетов.
Выделено из audio/ffmpegCore.js (рефакторинг, партия A): ядро
смешивало поиск ассетов и исполнение задач. Здесь ТОЛЬКО поиск
раскладки (v5-логика перенесена ДОСЛОВНО):
· порядок баз — сначала раскладка npm run vendor, потом корень;
· база проверяется ОДНИМ индикатором (index.js / ffmpeg-core.js),
  остальные файлы трогаем только если индикатор на месте;
· все пробы — HEAD (GET только при 405/501), тела не качаем;
· удачная раскладка запоминается в localStorage и на следующем
  старте подтверждается двумя запросами.
Итог прежний: в рабочей раскладке — ноль 404 в консоли.
ИНВАРИАНТЫ ПЕРЕЕЗДА:
· файл лежит в ТОЙ ЖЕ папке js/services/audio/, что и ffmpegCore,
  поэтому new URL(..., import.meta.url) резолвит базы идентично
  (js/vendor/ffmpeg, <корень>/vendor/ffmpeg, assets/ffmpeg);
· ключ localStorage 'onyx.ffmpeg.layout' НЕ менялся — сохранённые
  подсказки прошлых сессий продолжают работать;
· кэш раскладки (layout) — синглтон этого модуля; unload() ядра
  его не сбрасывает (как и раньше);
· логи '[FF]' и audit('ffmpeg.assets.missing') дословно прежние.
Потребитель: ffmpegCore.ensure() → pickLayout().
============================================================ */
import { audit } from '../../utils/audit.js';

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

let layout = null;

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

export async function pickLayout() {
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

// TODO: Future Enhancement — сброс раскладки из настроек (кнопка
// «переустановить движок») поверх того же pickLayout.
export default { pickLayout };