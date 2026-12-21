// js/views/player/cover.js
/* ============================================================
ONYX · Обложка экрана «Сейчас играет» — ОРКЕСТРАТОР.
ИЗМЕНЕНО (декомпозиция): файл держал плейсхолдер, резолв SD/HI,
кроссфейд с ретраями и 3D-наклон в одном замыкании. Теперь:
player/coverPlaceholder.js  узел плейсхолдера + is-empty/is-loaded
player/coverTilt.js         наклон внешнего wrap (rAF, гейты тира)
player/coverSource.js       ensureCover/ensureCoverHi + кэш → URL
Здесь остались только жизненный цикл картинки: субъект
(id + coverKey), кроссфейд, владение objectURL, ретраи, refresh.
ПОВЕДЕНИЕ НЕ МЕНЯЛОСЬ:
1) HI из кэша проверяется ПЕРВЫМ — если он есть, SD не показывается
вообще, экран сразу в оригинальном качестве;
2) пока оригинал извлекается, SD показывается РАЗМЫТЫМ (честное
ожидание), затем плавная замена; нет оригинала — размытие
снимается, SD остаётся резким;
3) на слабом тире и reduced-motion размытие не применяется;
4) трек БЕЗ обложки СНИМАЕТ картинку прошлого трека (dropImage +
revoke своего URL) и обнуляет shownId/shownKey — плейсхолдер
один не спасал, <img> лежал поверх него;
5) откат к прежней картинке при ошибке допустим только внутри ТОГО
ЖЕ трека, иначе чужой арт убирается;
6) кроссфейд между двумя покрытыми треками — без мигания
плейсхолдером (старая картинка живёт до проявления новой).
Контурный пульс — отдельный компонент (components/coverPulse.js),
сосед обложки внутри .pv-cover-pulse; EQ-якоря здесь нет.
ИЗМЕНЕНО (партия U1b):
· локальный lowPerf() удалён — единая проверка экономного тира
utils/perf.isLow() (источник тот же: html[data-perf]);
· Set таймеров кроссфейда заменён ОБЩИМ utils/timers.js;
retryTimer остался отдельным слотом (как в исходнике).
============================================================ */
import store from '../../store.js';
import perf from '../../utils/perf.js';
import { createTimers } from '../../utils/timers.js';
import { createCoverPlaceholder } from './coverPlaceholder.js';
import { createCoverTilt } from './coverTilt.js';
import * as source from './coverSource.js';

const MAX_EMPTY_RETRIES = 2;
const MAX_ERROR_RETRIES = 1;
const CROSSFADE_MS = 460;

export function createCover(refs, opts = {}) {
  const host = refs && refs.cover;
  const wrap = (refs && refs.coverWrap) || host;
  if (!host) {
    console.warn('[PlayerCover] refs.cover отсутствует — модуль не смонтирован');
    return { update() {}, refresh() {}, destroy() {} };
  }
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const placeholder = createCoverPlaceholder({ host });
  const tilt = createCoverTilt({ wrap, enabled: !opts.noTilt });

  let alive = true, token = 0;
  let img = null, ownUrl = null;
  let shownId = null, shownKey = null, currentId = null;
  let emptyRetries = 0, errorRetries = 0, retryTimer = 0;
  /* Единый реестр таймеров кроссфейда (уборка предыдущего <img>). */
  const cleanupTimers = createTimers({ label: 'PlayerCover', isAlive: () => alive });

  function dropImage() {
    if (img) { img.onload = null; img.onerror = null; img.remove(); img = null; }
    source.revokeUrl(ownUrl);
    ownUrl = null;
  }
  /** Пустое состояние: ни чужой картинки, ни ключа прошлого трека. */
  function clearArt() {
    dropImage();
    shownId = null;
    shownKey = null;
    placeholder.show(true);
  }
  function reset() {
    clearArt();
    currentId = null;
    emptyRetries = 0; errorRetries = 0;
  }
  /* Мягкое ожидание оригинала: размываем SD, а не растягиваем резкость. */
  function setSoft(on) {
    if (!img) return;
    const soft = !!on && !reduce && !perf.isLow();
    img.style.filter = soft ? 'blur(16px) saturate(1.05)' : '';
    img.style.transform = soft ? 'translateZ(0) scale(1.08)' : 'translateZ(0)';
  }

  /* ---------- монтаж с кроссфейдом ---------- */
  function mountImage(url, owned, id, key, soft = false) {
    const prevImg = img, prevOwn = ownUrl, prevId = shownId;
    /* Откат к прежней картинке допустим только внутри того же трека. */
    const sameSubject = prevId === id;
    const el = document.createElement('img');
    el.alt = '';
    el.decoding = 'async';
    el.draggable = false;
    el.style.cssText = [
      'position:absolute', 'inset:0', 'width:100%', 'height:100%',
      'object-fit:cover', 'object-position:center', 'display:block',
      'border-radius:inherit', 'opacity:0', 'transform:translateZ(0)',
      'transition:opacity ' + CROSSFADE_MS + 'ms var(--ease, ease), filter ' + CROSSFADE_MS + 'ms var(--ease, ease)',
      'will-change:opacity', 'pointer-events:none', 'z-index:0',
    ].join(';');
    img = el;
    ownUrl = owned ? url : null;
    shownId = id;
    shownKey = key;
    /* EQ-якоря нет: img добавляется после плейсхолдера. */
    host.appendChild(el);
    if (soft) setSoft(true);

    let settled = false;
    const cleanupPrev = () => {
      if (prevImg) { prevImg.onload = null; prevImg.onerror = null; prevImg.remove(); }
      source.revokeUrl(prevOwn);
    };
    const reveal = () => {
      if (settled) return;
      settled = true;
      if (!alive || img !== el) { el.remove(); if (owned) source.revokeUrl(url); return; }
      requestAnimationFrame(() => { if (img === el) el.style.opacity = '1'; });
      placeholder.show(false);
      errorRetries = 0;
      cleanupTimers.later(cleanupPrev, CROSSFADE_MS + 40);
    };
    const fail = reason => {
      if (settled) return;
      settled = true;
      el.remove();
      if (owned) source.revokeUrl(url);
      if (!alive || img !== el) return;
      console.warn('[PlayerCover] обложка не загрузилась (' + reason + '):', id);
      if (sameSubject && prevImg) {
        /* Тот же трек, прежняя ступень качества — откат без мигания. */
        img = prevImg;
        ownUrl = prevOwn;
        placeholder.show(false);
        return;
      }
      /* Чужая картинка не должна переживать смену трека. */
      cleanupPrev();
      img = null; ownUrl = null;
      shownId = null; shownKey = null;
      placeholder.show(true);
      if (errorRetries < MAX_ERROR_RETRIES) {
        errorRetries++;
        clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          if (!alive) return;
          const t = store.findTrack(id);
          if (t) update(t);
        }, 260);
      }
    };
    el.onload = () => (el.naturalWidth > 0 ? reveal() : fail('naturalWidth=0'));
    el.onerror = () => fail('onerror');
    el.src = url;
    if (el.complete && el.naturalWidth > 0) reveal();
  }

  /* ---------- публичное обновление ---------- */
  async function update(track) {
    const mine = ++token;
    clearTimeout(retryTimer);
    retryTimer = 0;
    if (!track) { reset(); return; }
    if (currentId !== track.id) { emptyRetries = 0; errorRetries = 0; }
    currentId = track.id;

    /* 1) Оригинал уже в кэше → показываем его сразу, без SD-ступени. */
    let cached = null;
    try { cached = await source.resolveCachedHi(track); } catch (_) { cached = null; }
    if (!alive || mine !== token) return;
    if (cached) {
      if (!(img && shownId === track.id && shownKey === cached.key)) {
        const res = source.adoptBlob(cached.blob, cached.key);
        mountImage(res.url, res.owned, track.id, res.key, false);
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
      if (img && shownId === track.id && shownKey === sd.key) source.revokeIfOwned(sd);
      else mountImage(sd.url, sd.owned, track.id, sd.key, true);
      emptyRetries = 0;
    }

    /* 3) Оригинал: резкая замена. Нет оригинала — снимаем размытие. */
    let hi = null;
    try { hi = await source.resolveHi(track); } catch (_) { hi = null; }
    if (!alive || mine !== token) { source.revokeIfOwned(hi); return; }
    if (hi && hi.url) {
      if (hi.key !== shownKey) {
        mountImage(hi.url, hi.owned, track.id, hi.key, false);
        console.log('[PlayerCover] обложка в оригинале:', track.name);
      } else {
        source.revokeIfOwned(hi);
        setSoft(false);
      }
      emptyRetries = 0;
    } else if (img && shownId === track.id) {
      setSoft(false);
    }

    /* 4) Арта нет вовсе: снимаем картинку прошлого трека. */
    if (!sd.url && !(hi && hi.url)) {
      if (img) {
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
    if (t) { shownKey = null; update(t); }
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
      cleanupTimers.clear();
      tilt.destroy();
      dropImage();
      placeholder.destroy();
    },
  };
}
export default { createCover };