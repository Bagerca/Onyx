// js/utils/vendorUrls.js
/* ============================================================
ONYX · Единый реестр адресов внешних библиотек (vendor → CDN).
Раньше списки URL были размазаны по tagReader / tagMux /
coverService / waveform и РАЗНЫЕ (2/3/3 адреса jsmediatags).
Теперь один источник: локальный vendor (офлайн в APK) → CDN.
Порядок = приоритет; loadScript/loadModule пробуют по очереди.
============================================================ */

export const JSMEDIATAGS_URLS = [
  'js/vendor/jsmediatags.min.js',
  'assets/vendor/jsmediatags.min.js',
  'https://cdn.jsdelivr.net/npm/jsmediatags@3.9.7/dist/jsmediatags.min.js',
];

export const ID3WRITER_URLS = [
  'js/vendor/browser-id3-writer.js',
  'assets/vendor/browser-id3-writer.js',
  'https://cdn.jsdelivr.net/npm/browser-id3-writer@4.4.0/dist/browser-id3-writer.js',
];

export const WAVESURFER_URLS = [
  'js/vendor/wavesurfer.esm.js',
  'https://cdn.jsdelivr.net/npm/wavesurfer.js@7/dist/wavesurfer.esm.js',
];

export const REGIONS_URLS = [
  'js/vendor/plugins/regions.esm.js',
  'https://cdn.jsdelivr.net/npm/wavesurfer.js@7/dist/plugins/regions.esm.js',
];

// TODO: Future Enhancement — пиновать версии CDN из package.json автоматически.
export default { JSMEDIATAGS_URLS, ID3WRITER_URLS, WAVESURFER_URLS, REGIONS_URLS };