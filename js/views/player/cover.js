// js/views/player/cover.js
/* ============================================================
ONYX · Обложка экрана «Сейчас играет» — ОРКЕСТРАТОР.
ИЗМЕНЕНО (декомпозиция): файл держал лестницу качества И протокол
жизненного цикла <img> в одном замыкании. Теперь:
player/coverImage.js        ЕДИНСТВЕННЫЙ писатель img/ownUrl/
                            shownId/shownKey: mount/reveal/fail/
                            rollback, settled-guard, flushPrev,
                            setSoft, счётчик error-retry
player/coverPlaceholder.js  узел плейсхолдера + is-empty/is-loaded
player/coverSource.js       ensureCover/ensureCoverHi + кэш → URL
components/holoCard.js      голография + наклон (один владелец transform)
components/shaderTransition.js  WebGL-переход (фасад над effects/gl/prefs)
Здесь только сборка и лестница: токен устаревания, cachedHi →
preview → hi → no-art, emptyRetries, ЕДИНЫЙ слот retryTimer
(error-повтор 260 мс из coverImage через hooks.onRetry и
empty-повтор 420·n мс — оба в одном слоте, как в исходнике),
refresh/destroy.

ПУБЛИЧНЫЙ КОНТРАКТ НЕ ИЗМЕНИЛСЯ: createCover(refs, opts) →
{ update, refresh, destroy } — playerView не правится.
ПОВЕДЕНИЕ НЕ МЕНЯЛОСЬ:
1) HI из кэша проверяется ПЕРВЫМ — SD не показывается вовсе;
2) пока оригинал извлекается, SD размыт; нет оригинала — резкий SD;
3) low-тир/reduced-motion — без размытия, шейдера и голографии;
4) трек БЕЗ обложки снимает арт прошлого (clear + revoke);
5) кроссфейд между покрытыми треками — без мигания плейсхолдером;
6) shader.cancel() в начале update — устаревший переход не
   дорисовывает чужой арт; протокол cancel/flushPrev целиком
   живёт в coverImage и перенесён туда дословно.
Порядок destroy: image → shader → holo → placeholder (образка
картинки гасит onFinish вытесненного перехода до сноса GL).
Контурный пульс — сосед (components/coverPulse.js): шейдер-канвас
(z1) и holo-слои (z2) ВНУТРИ .pv-cover, клипуются его радиусом.
============================================================ */
import store from '../../store.js';
import { createCoverPlaceholder } from './coverPlaceholder.js';
import { createCoverImage } from './coverImage.js';
import { createHoloCard } from '../../components/holoCard.js';
import { mountShader } from '../../components/shaderTransition.js';
import * as source from './coverSource.js';

const MAX_EMPTY_RETRIES = 2;

export function createCover(refs, opts = {}) {
  const host = refs && refs.cover;
  const wrap = (refs && refs.coverWrap) || host;
  if (!host) {
    console.warn('[PlayerCover] refs.cover отсутствует — модуль не смонтирован');
    return { update() {}, refresh() {}, destroy() {} };
  }

  let alive = true, token = 0;
  let currentId = null;
  let emptyRetries = 0, retryTimer = 0;

  const placeholder = createCoverPlaceholder({ host });
  /* Голография заменяет прежний coverTilt: один владелец transform. */
  const holo = createHoloCard({ host, wrap });
  /* Шейдер-переход: ленивый GL, в покое ноль работы. */
  const shader = mountShader(host);
  /* Жизненный цикл картинки: единственный писатель img/ключей. */
  const image = createCoverImage({
    host,
    placeholder,
    shader,
    allowShader: opts.noTilt !== true,
    hooks: {
      /* Error-повтор: единый слот таймера с empty-повтором (как в
         исходной версии — update() гасит его первым делом). */
      onRetry: id => {
        clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          if (!alive) return;
          const t = store.findTrack(id);
          if (t) update(t);
        }, 260);
      },
    },
  });

  /** Пустое состояние: ни чужой картинки, ни ключа прошлого трека. */
  function clearArt() {
    shader.cancel();
    image.clear();
    placeholder.show(true);
  }

  function reset() {
    clearArt();
    currentId = null;
    emptyRetries = 0;
    image.resetRetries();
  }

  /* ---------- публичное обновление (лестница качества) ---------- */
  async function update(track) {
    const mine = ++token;
    clearTimeout(retryTimer);
    retryTimer = 0;
    /* Быстрая смена треков: устаревший переход не дорисовывает чужой
       арт; cancel честно чистит его prev-img и URL. */
    shader.cancel();
    if (!track) { reset(); return; }
    if (currentId !== track.id) { emptyRetries = 0; image.resetRetries(); }
    currentId = track.id;

    /* 1) Оригинал уже в кэше → показываем его сразу, без SD-ступени. */
    let cached = null;
    try { cached = await source.resolveCachedHi(track); } catch (_) { cached = null; }
    if (!alive || mine !== token) return;
    if (cached) {
      if (!(image.img && image.shownId === track.id && image.shownKey === cached.key)) {
        const res = source.adoptBlob(cached.blob, cached.key);
        image.mount(res.url, res.owned, track.id, res.key, false);
      }
      emptyRetries = 0;
      return;
    }

    /* 2) Превью — мягкий плейсхолдер, пока оригинал извлекается. */
    let sd;
    try { sd = await source.resolvePreview(track); }
    catch (e) {
      console.warn('[PlayerCover] обложка недоступна:', e && e.message);
      sd = { url: null, owned: false, key: null };
    }
    if (!alive || mine !== token) { source.revokeIfOwned(sd); return; }
    if (sd.url) {
      if (image.img && image.shownId === track.id && image.shownKey === sd.key) source.revokeIfOwned(sd);
      else image.mount(sd.url, sd.owned, track.id, sd.key, true);
      emptyRetries = 0;
    }

    /* 3) Оригинал: резкая замена. Нет оригинала — снимаем размытие. */
    let hi = null;
    try { hi = await source.resolveHi(track); } catch (_) { hi = null; }
    if (!alive || mine !== token) { source.revokeIfOwned(hi); return; }
    if (hi && hi.url) {
      if (hi.key !== image.shownKey) {
        image.mount(hi.url, hi.owned, track.id, hi.key, false);
        console.log('[PlayerCover] обложка в оригинале:', track.name);
      } else {
        source.revokeIfOwned(hi);
        image.setSoft(false);
      }
      emptyRetries = 0;
    } else if (image.img && image.shownId === track.id) {
      image.setSoft(false);
    }

    /* 4) Арта нет вовсе: снимаем картинку прошлого трека. */
    if (!sd.url && !(hi && hi.url)) {
      if (image.img) {
        console.log('[PlayerCover] трек без обложки — снимаю арт прошлого:', track.name);
        clearArt();
      } else {
        placeholder.show(true);
      }
      if (emptyRetries < MAX_EMPTY_RETRIES) {
        emptyRetries++;
        retryTimer = setTimeout(() => {
          if (!alive) return;
          const t = store.findTrack(currentId);
          if (t) update(t);
        }, 420 * emptyRetries);
      }
    }
  }

  function refresh() {
    if (!alive || !currentId) return;
    const t = store.findTrack(currentId);
    if (t) { image.clearKey(); update(t); }
  }

  placeholder.show(true);

  // TODO: Future Enhancement — палитра из 2–3 доминант оригинала для ауры.
  return {
    update,
    refresh,
    destroy() {
      alive = false;
      token++;
      clearTimeout(retryTimer);
      retryTimer = 0;
      image.destroy();
      shader.destroy();
      holo.destroy();
      placeholder.destroy();
    },
  };
}

export default { createCover };