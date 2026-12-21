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
НОВОЕ: ПРОГРЕСС ОБХОДА ПАПОК (S.walk).
На телефоне обход SAF — это один IPC-вызов listFiles НА КАЖДЫЙ
каталог; у папки с 1500 треков это сотни последовательных
 round-trip'ов, то есть десятки секунд ДО первого индекса.
Прежняя версия молчала всё это время: store.setScan звался только
в scan(), который начинается ПОСЛЕ полного обхода. Пользователь
видел пустую библиотеку без единого признака работы.
Теперь обход публикует живой счётчик (найдено / каталогов /
текущий путь), а треки стримятся в Store по мере нахождения.
· WALK_CONCURRENCY — сколько каталогов SAF читается параллельно.
  Последовательный обход был главным тормозом: провайдер документа
  отвечает 50–300 мс, и 200 каталогов давали минуту простоя.
  Четыре параллельных запроса ускоряют обход в разы и не душат
  провайдер (он и так обрабатывает каждый вызов в своём потоке).
· WALK_REPORT_MS / STREAM_BATCH / STREAM_MS — частота обновления
  счётчика и публикации найденных треков в интерфейс.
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

/* --- Живой обход папки --- */
/* Параллельных запросов каталога SAF (bridge вызывает свой Thread). */
export const WALK_CONCURRENCY = 4;
/* Как часто обход докладывает счётчик в UI, мс. */
export const WALK_REPORT_MS = 280;
/* Сколько найденных записей копится до внеочередной публикации. */
export const STREAM_BATCH = 60;
/* Минимальный интервал публикации найденных треков в Store, мс. */
export const STREAM_MS = 360;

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
  /* --- живой прогресс обхода (читают scanReport и хуки пикера) --- */
  walk: { found: 0, visited: 0, dirs: 0, path: '' },
  /* --- отчёт последнего обхода/скана --- */
  scanSkipped: [],          // [{ path, reason, detail }]
  scanIgnored: [],          // [{ path, type }] — не аудио и не картинка
  scanCollisions: [],       // [{ path, base, id }] — солёные id
  scanByMime: 0,            // сколько добрано по MIME, а не по имени
};

/** Сброс счётчиков живого обхода (зовётся перед каждым walk). */
export function resetWalk() {
  S.walk = { found: 0, visited: 0, dirs: 0, path: '' };
}

export default {
  S, CAP, IMAGE_CAP, RESTORE_TIMEOUT_MS,
  UNKNOWN_PROBE_CAP, IGNORED_REPORT_CAP, TEXT_MIME,
  WALK_CONCURRENCY, WALK_REPORT_MS, STREAM_BATCH, STREAM_MS,
  resetWalk,
};