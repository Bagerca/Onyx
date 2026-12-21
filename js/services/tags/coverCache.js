// js/services/tags/coverCache.js
/* ============================================================
ONYX · Кэш обложек — ТОНКИЙ ФАСАД (разделение завершено).
Бывший файл на 14 КБ держал шесть обязанностей сразу: ключи,
objectURL-LRU, IndexedDB, даунскейл, отметки «обложки нет» и
персист coverKey. Теперь здесь только реэкспорты публичного
контракта 1:1 — потребители импортируют этот путь как раньше:
tags/coverService, tags/tagReader, tags/tagWriter, tags/tagQueue,
tagService, views/player/coverSource, views/editor/saveFlow,
views/trimmer/saveFlow.

Карта подмодулей (js/services/tags/coverCache/):
keys.js    версия v5, coverKeyOf/newKey/fallbackKey/hiKeyOf,
           isFreshCoverKey/usable/normalizeKey/keyFrom (чистые)
urls.js    SD/HI LRU по тиру, grace-revoke 60 с, bust/bustHi
tried.js   RAM-отметки «файл разобран, обложки нет»
blobs.js   db.covers: get/put/putHi/delete/migrate, даунскейл,
           дедуп записи, persistTrack, invalidateCovers, stats

ИНВАРИАНТЫ:
· зависимости однонаправленные: urls → keys, blobs → keys/urls/tried;
  обратных импортов нет, циклов не возникает;
· SD = 512 для всех путей; HI = оригинал (даунскейл только >2.5 МБ);
· default-объект повторяет состав ключей прежнего файла;
· usable/normalizeKey/keyFrom — внутренние контракты подмодулей,
  наружу через фасад не экспортируются.
============================================================ */
import {
  COVER_KEY_VERSION, coverKeyOf, newKey, fallbackKey, isFreshCoverKey, hiKeyOf,
} from './coverCache/keys.js';
import { pushUrl, urlFor, bust, bustHi } from './coverCache/urls.js';
import { markTried, untried, wasTried, isTried } from './coverCache/tried.js';
import {
  COVER_SIZE, COVER_HI_SIZE,
  getBlob, getHiBlob, coverUrl, hiUrl,
  putCover, putCoverHi, deleteCover, migrate,
  persistTrack, invalidateCovers, stats,
} from './coverCache/blobs.js';

/* Именованные экспорты — полный публичный контракт прежнего файла. */
export {
  COVER_KEY_VERSION, COVER_SIZE, COVER_HI_SIZE,
  coverKeyOf, newKey, fallbackKey, isFreshCoverKey, hiKeyOf,
  pushUrl, urlFor, bust, bustHi,
  getBlob, getHiBlob, coverUrl, hiUrl,
  putCover, putCoverHi, deleteCover, migrate,
  markTried, untried, wasTried, isTried,
  persistTrack, invalidateCovers, stats,
};

console.log('[Tags] фасад coverCache собран: keys/urls/tried/blobs');

export default {
  COVER_KEY_VERSION, COVER_SIZE, COVER_HI_SIZE,
  coverKeyOf, newKey, fallbackKey, isFreshCoverKey, hiKeyOf,
  pushUrl, urlFor, bust, bustHi, getBlob, getHiBlob, coverUrl, hiUrl,
  putCover, putCoverHi, deleteCover, migrate,
  markTried, untried, wasTried, isTried, persistTrack, invalidateCovers, stats,
};