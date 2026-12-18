// js/services/file/state.js
/* ============================================================
ONYX · Файловый сервис · ЕДИНЫЙ ВЛАДЕЛЕЦ СОСТОЯНИЯ.
Выделено из services/fileService.js (946 строк, 10 обязанностей).
Раньше это были module-level `let` в одном файле; при разбиении на
модули такие переменные разъехались бы по копиям и восстановление
доступа рассинхронизировалось бы с пикерами и сканом.
ИНВАРИАНТ: все мутации идут ТОЛЬКО через S.* — локальных
`let dirHandle = …` в подмодулях быть не должно. ES-модуль —
синглтон, поэтому S один на всё приложение.
Что живёт здесь:
· webFiles / webImages — снимки File по относительным путям;
· safImages — реестр картинок SAF (аватары исполнителей);
· dirHandle / safTree — выбранные источники (персист в db.kv);
· needsRescan — права утеряны, нужен повторный выбор папки;
· inited / restoring / restoreDone / restoreGen / waitLogged —
  гонка restore/ready: gen-токен отсекает устаревший обход;
· scanSkipped / scanIgnored / scanCollisions / scanByMime —
  отчёт последнего обхода (scanReport), пишут webFs/safFs/scan.
Лимиты обхода и MIME сайдкаров — тоже здесь, чтобы обход web и SAF
гарантированно жил по одним правилам.
============================================================ */

/* Потолок треков за один обход (защита от гигантских папок). */
export const CAP = 5000;
/* Потолок картинок-аватаров в реестре. */
export const IMAGE_CAP = 400;
/* Сколько ready() ждёт восстановления доступа, прежде чем сдаться. */
export const RESTORE_TIMEOUT_MS = 25000;
/* Сколько «неопознанных» записей пробуем добрать по MIME (getFile —
только метаданные, тело не читается). */
export const UNKNOWN_PROBE_CAP = 800;
/* Сколько неопознанных показываем в отчёте обхода. */
export const IGNORED_REPORT_CAP = 60;
/* Текстовые сайдкары в корне папки (onyx-colors / onyx-artists). */
export const TEXT_MIME = 'application/json';

export const S = {
  /* --- снимки файлов --- */
  webFiles: new Map(),      // path → File
  webImages: new Map(),     // path → File (картинки-аватары)
  safImages: [],            // [{ path, name, size, mtime, uri, source }]

  /* --- источники --- */
  dirHandle: null,          // FileSystemDirectoryHandle (web)
  safTree: null,            // content://… дерево SAF (native)
  needsRescan: false,

  /* --- гонка восстановления доступа --- */
  inited: false,
  restoring: null,          // Promise текущего обхода-восстановления
  restoreDone: false,
  restoreGen: 0,            // ++ при markRestored: устаревший обход не пишет
  waitLogged: false,

  /* --- отчёт последнего обхода/скана --- */
  scanSkipped: [],          // [{ path, reason, detail }]
  scanIgnored: [],          // [{ path, type }] — не аудио и не картинка
  scanCollisions: [],       // [{ path, base, id }] — солёные id
  scanByMime: 0,            // сколько добрано по MIME, а не по имени
};

export default {
  S, CAP, IMAGE_CAP, RESTORE_TIMEOUT_MS,
  UNKNOWN_PROBE_CAP, IGNORED_REPORT_CAP, TEXT_MIME,
};