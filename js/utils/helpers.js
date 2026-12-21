// js/utils/helpers.js
/* ============================================================
ONYX · Утилиты — ТОНКИЙ ФАСАД (рефакторинг, партия A).
Бывший файл держал ~10 обязанностей сразу: DOM, форматирование,
классификацию имён, clipboard, мост Capacitor, id/RNG, даунскейл
изображений и загрузку библиотек. Теперь здесь только реэкспорты
публичного контракта — потребители (60+ модулей) импортируют
этот путь как раньше, правки не нужны.
ИЗМЕНЕНО (партия U1): аддитивный реэкспорт cssEscape из dom.js
(единый экранировщик селекторов с fallback). Прежние 32 экспорта
не тронуты — поверхность только расширена.
Карта подмодулей:
fn.js         clamp / sleep / debounce / listEquals (чистые)
format.js     fmtTime / fmtTimeFine / fmtBytes / collator
fileNames.js  AUDIO_EXTS / IMAGE_EXTS / normalizeFileName / extOf /
baseName / isAudio / isImage / imageMime /
audioExtFromMime / trackExt / ensureExt
dom.js        $ / $$ / esc / cssEscape / paintRange
clipboard.js  copyText (async API → execCommand fallback)
native.js     isNative / capPlugin
random.js     uid / hashId (DJB2, ЗАМОРОЖЕН) / mulberry32
image.js      + downscaleImage ( семафор декодов живёт там )
loader.js     + loadScript / blobToDataURL
ИНВАРИАНТЫ:
· зависимости однонаправленные: листья ничего не импортируют
(кроме dom → fn), фасад импортирует листья — циклов нет;
· семафор декодов и RNG остались модульными синглтонами;
· listEquals сохранён (потребитель появится в партии U1b:
editor/draft.sameList переедет на него), поведение функций
дословно прежнее.
============================================================ */
export { clamp, sleep, debounce, listEquals } from './fn.js';
export { fmtTime, fmtTimeFine, fmtBytes, collator } from './format.js';
export {
AUDIO_EXTS, IMAGE_EXTS, normalizeFileName, extOf, baseName,
isAudio, isImage, imageMime, audioExtFromMime, trackExt, ensureExt,
} from './fileNames.js';
export { $, $$, esc, cssEscape, paintRange } from './dom.js';
export { copyText } from './clipboard.js';
export { isNative, capPlugin } from './native.js';
export { uid, hashId, mulberry32 } from './random.js';
export { downscaleImage } from './image.js';
export { loadScript, blobToDataURL } from './loader.js';
console.log('[Helpers] фасад собран: fn/format/fileNames/dom/clipboard/native/random + image/loader');
// TODO: Future Enhancement — новые группы утилит подключаются одним
// подмодулем + реэкспортом здесь; потребители не меняются.