// js/utils/audioProbe.js
/* ============================================================
ONYX · Единый Audio-пробник длительности (timeout + cleanup + revoke).
УНИФИКАЦИЯ (партия U1): структура пробника была написана дважды —
tags/tagReader.probeDuration(track) (async-URL, таймаут 9000 мс) и
trimmer/saveFlow.probeDuration(blob) (objectURL, таймаут 6000 мс).
Теперь ядро одно; таймауты и владение URL задаются вызывающим,
проводка — партия U1b.

probeDuration(source, opts) → Promise<number> (0 = не удалось):
· source — строка-URL | Blob | () => Promise<string|null>:
  - Blob: objectURL создаётся здесь и отзывается в finish (revoke=true);
  - функция-провайдер: таймер стартует СРАЗУ (как в tagReader),
    поздний URL после таймаута отзывается, если он blob и revoke=true;
  - строка: revoke по флагу (native https-URL не трогаем — guard blob:).
· finish: снятие обработчиков, removeAttribute('src')+load(),
  revoke своего blob-URL, resolve валидной длительности или 0.
Никогда не бросает. Модуль чистый: ничего не импортирует.
============================================================ */

/**
 * @param {string|Blob|(()=>Promise<string|null>|string|null)} source
 * @param {Object} [o]
 * @param {number} [o.timeoutMs=9000] таймаут пробника (мс)
 * @param {boolean} [o.revoke=false]  URL принадлежит пробнику (отзывать)
 * @param {string} [o.label='AudioProbe'] префикс лога ('Tags'/'TrimSave')
 * @param {string} [o.name='']        имя трека для лога
 * @returns {Promise<number>} длительность в секундах или 0
 */
export function probeDuration(source, { timeoutMs = 9000, revoke = false, label = 'AudioProbe', name = '' } = {}) {
  return new Promise(resolve => {
    let done = false, url = null, timer = 0;
    let own = !!revoke;
    const probe = new Audio();
    probe.preload = 'metadata';

    const finish = val => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      probe.onloadedmetadata = null;
      probe.onerror = null;
      try { probe.removeAttribute('src'); probe.load(); } catch (_) { /* noop */ }
      if (own && url && url.startsWith('blob:')) {
        try { URL.revokeObjectURL(url); } catch (_) { /* noop */ }
      }
      resolve(Number.isFinite(val) && val > 0 ? val : 0);
    };

    timer = setTimeout(() => finish(0), Math.max(1, Number(timeoutMs) || 9000));
    probe.onloadedmetadata = () => finish(probe.duration);
    probe.onerror = () => finish(0);

    const attach = u => {
      url = u || null;
      if (!url) { finish(0); return; }
      if (done) {
        /* Поздний URL (таймаут сработал раньше провайдера) — не утекаем. */
        if (own && url.startsWith('blob:')) {
          try { URL.revokeObjectURL(url); } catch (_) { /* noop */ }
        }
        return;
      }
      probe.src = url;
    };

    try {
      if (typeof source === 'string') {
        attach(source);
      } else if (typeof Blob !== 'undefined' && source instanceof Blob) {
        own = true;   // свой objectURL — всегда отзываем
        attach(URL.createObjectURL(source));
      } else if (typeof source === 'function') {
        Promise.resolve()
          .then(source)
          .then(attach)
          .catch(e => {
            console.warn('[' + label + '] probeDuration:', name, e && e.message);
            finish(0);
          });
      } else {
        finish(0);
      }
    } catch (e) {
      console.warn('[' + label + '] probeDuration:', name, e && e.message);
      finish(0);
    }
  });
}

// TODO: Future Enhancement — fallback-пробник через decodeAudioData
// для контейнеров, которые <audio> не умеет метаданными.
export default { probeDuration };