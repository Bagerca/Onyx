// js/views/player/cover.js
/* ============================================================
ONYX · Обложка экрана «Сейчас играет».
ФИКС «МЫЛО НА ВСЬ ЭКРАН»:
раньше ВСЕГДА сначала монтировалось SD-превью (300px), растянутое
до ~1000 физических пикселей, и только потом — оригинал. Если HI
не приезжал (липкий hiFailed, вытеснение из кэша), мыло оставалось.
Теперь:
1) HI из кэша проверяется ПЕРВЫМ — если он есть, SD не показывается
вообще, экран сразу в оригинальном качестве;
2) пока оригинал извлекается, SD показывается РАЗМЫТЫМ (честное
«ожидание», а не растянутая резкость), затем плавная замена;
3) если оригинала нет — размытие снимается, SD остаётся резким;
4) на слабом тире и reduced-motion размытие не применяется.

ФИКС «НА ТРЕКЕ БЕЗ ОБЛОЖКИ ВИДНА ОБЛОЖКА ПРОШЛОГО»:
когда у нового трека арта нет, update() только показывал
плейсхолдер, а <img> предыдущего трека ОСТАВАЛСЯ в DOM. Он
добавляется после плейсхолдера и рисуется поверх него — экран
показывал чужую обложку до самой смены трека на «покрытый».
Теперь отсутствие арта у нового субъекта СНИМАЕТ картинку
(dropImage + revoke собственного URL) и обнуляет shownId/shownKey.
Тот же инвариант в fail(): откат к прежней картинкеallowed только
если она принадлежит ЭТОМУ ЖЕ треку — иначе чужой арт убирается.
Кроссфейд между двумя покрытыми треками не тронут: старая
картинка живёт до проявления новой (без мигания плейсхолдером).

КОНТУРНЫЙ ПУЛЬС: 5-полосный EQ убран из обложки — индикатор
живёт отдельным компонентом components/coverPulse.js (canvas-
оверлей СОСЕД .pv-cover внутри .pv-cover-pulse). Этот модуль
больше не монтирует spectrum и не держит якорь eq: img просто
добавляется в host после плейсхолдера. 3D-наклон остаётся на
ВНЕШНЕМ .pv-cover-wrap — пульс пишет scale на внутреннюю обёртку,
конфликта transform'ов нет.
============================================================ */
import store from '../../store.js';
import tagService from '../../services/tagService.js';
import { getBlob, getHiBlob } from '../../services/tags/coverCache.js';
import { icon } from '../../utils/icons.js';

const MAX_EMPTY_RETRIES = 2;
const MAX_ERROR_RETRIES = 1;
const CROSSFADE_MS = 460;

function lowPerf() { return document.documentElement.dataset.perf === 'low'; }

export function createCover(refs, opts = {}) {
  const host = refs && refs.cover;
  const wrap = (refs && refs.coverWrap) || host;
  if (!host) {
    console.warn('[PlayerScreen] cover: refs.cover отсутствует — модуль не смонтирован');
    return { update() {}, refresh() {}, destroy() {} };
  }
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let alive = true, token = 0;
  let img = null, ownUrl = null;
  let shownId = null, shownKey = null, currentId = null;
  let emptyRetries = 0, errorRetries = 0, retryTimer = 0;
  let ph = null, phOwned = false;
  let tiltRaf = 0, tiltEvent = null;
  const cleanupTimers = new Set();

  /* ---------- плейсхолдер ---------- */
  function findPlaceholder() {
    const known = host.querySelector('[data-cover-ph], [data-ph], .pv-cover-ph, .player-cover-ph');
    if (known) return known;
    for (const k of Array.from(host.children)) {
      if (k.tagName === 'IMG') continue;
      if (k.tagName === 'svg' || k.querySelector('svg')) return k;
    }
    const el = document.createElement('span');
    el.className = 'pv-cover-fallback';
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = [
      'position:absolute', 'inset:0', 'display:grid', 'place-items:center',
      'color:var(--text-3, currentColor)', 'opacity:.55', 'pointer-events:none',
      'transition:opacity var(--motion-med, 240ms) var(--ease, ease)',
    ].join(';');
    el.innerHTML = icon('disc');
    const svg = el.querySelector('svg');
    if (svg) { svg.style.width = '34%'; svg.style.height = '34%'; }
    host.insertBefore(el, host.firstChild);
    phOwned = true;
    return el;
  }

  function showPlaceholder(on) {
    if (!ph) ph = findPlaceholder();
    if (!ph) return;
    ph.classList.toggle('hidden', !on);
    ph.style.display = on ? '' : 'none';
    host.classList.toggle('is-empty', on);
    host.classList.toggle('is-loaded', !on);
  }

  function revoke(url) { if (url) { try { URL.revokeObjectURL(url); } catch (_) { /* noop */ } } }
  function revokeIfOwned(res) { if (res && res.owned) revoke(res.url); }

  function dropImage() {
    if (img) { img.onload = null; img.onerror = null; img.remove(); img = null; }
    revoke(ownUrl);
    ownUrl = null;
  }

  /** Пустое состояние: ни чужой картинки, ни ключа прошлого трека. */
  function clearArt() {
    dropImage();
    shownId = null;
    shownKey = null;
    showPlaceholder(true);
  }

  function reset() {
    clearArt();
    currentId = null;
    emptyRetries = 0; errorRetries = 0;
  }

  /* Мягкое ожидание оригинала: размываем SD, а не растягиваем резкость. */
  function setSoft(on) {
    if (!img) return;
    const soft = !!on && !reduce && !lowPerf();
    img.style.filter = soft ? 'blur(16px) saturate(1.05)' : '';
    img.style.transform = soft ? 'translateZ(0) scale(1.08)' : 'translateZ(0)';
  }

  /* ---------- ступень 1: превью ---------- */
  async function resolvePreview(track) {
    let fresh = store.findTrack(track.id) || track;
    let direct = null;
    try { direct = await tagService.ensureCover(fresh); }
    catch (e) { console.warn('[PlayerScreen] превью обложки:', track.name, e && e.message); }
    fresh = store.findTrack(track.id) || fresh;
    const key = typeof fresh.coverKey === 'string' ? fresh.coverKey
      : (typeof track.coverKey === 'string' ? track.coverKey : null);
    if (key) {
      const blob = await getBlob(key);
      if (blob) return { url: URL.createObjectURL(blob), owned: true, key: key + ':sd' };
    }
    if (direct) return { url: direct, owned: false, key: (key || direct) + ':url' };
    return { url: null, owned: false, key: null };
  }

  /* ---------- ступень 2: оригинал ---------- */
  async function resolveHi(track) {
    if (typeof tagService.ensureCoverHi !== 'function') return null;
    try { await tagService.ensureCoverHi(store.findTrack(track.id) || track); }
    catch (e) { console.warn('[PlayerScreen] оригинал обложки недоступен:', e && e.message); return null; }
    const fresh = store.findTrack(track.id) || track;
    const key = typeof fresh.coverKey === 'string' ? fresh.coverKey : null;
    if (!key) return null;
    const blob = await getHiBlob(key);
    if (!blob) return null;
    return { url: URL.createObjectURL(blob), owned: true, key: key + ':hi' };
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

    /* EQ-якоря больше нет: img добавляется после плейсхолдера. */
    host.appendChild(el);
    if (soft) setSoft(true);

    let settled = false;
    const cleanupPrev = () => {
      if (prevImg) { prevImg.onload = null; prevImg.onerror = null; prevImg.remove(); }
      revoke(prevOwn);
    };

    const reveal = () => {
      if (settled) return;
      settled = true;
      if (!alive || img !== el) { el.remove(); if (owned) revoke(url); return; }
      requestAnimationFrame(() => { if (img === el) el.style.opacity = '1'; });
      showPlaceholder(false);
      errorRetries = 0;
      const t = setTimeout(() => { cleanupTimers.delete(t); cleanupPrev(); }, CROSSFADE_MS + 40);
      cleanupTimers.add(t);
    };

    const fail = reason => {
      if (settled) return;
      settled = true;
      el.remove();
      if (owned) revoke(url);
      if (!alive || img !== el) return;
      console.warn('[PlayerScreen] обложка не загрузилась (' + reason + '):', id);
      if (sameSubject && prevImg) {
        /* Тот же трек, прежняя ступень качества — откат без мигания. */
        img = prevImg;
        ownUrl = prevOwn;
        showPlaceholder(false);
        return;
      }
      /* Чужая картинка не должна переживать смену трека. */
      cleanupPrev();
      img = null; ownUrl = null;
      shownId = null; shownKey = null;
      showPlaceholder(true);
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
    const start = store.findTrack(track.id) || track;
    const startKey = typeof start.coverKey === 'string' ? start.coverKey : null;
    if (startKey) {
      let cachedHi = null;
      try { cachedHi = await getHiBlob(startKey); } catch (_) { cachedHi = null; }
      if (!alive || mine !== token) return;
      if (cachedHi) {
        const key = startKey + ':hi';
        if (!(img && shownId === track.id && shownKey === key)) {
          mountImage(URL.createObjectURL(cachedHi), true, track.id, key, false);
        }
        emptyRetries = 0;
        return;
      }
    }

    /* 2) Превью — мягкий плейсхолдер, пока оригинал извлекается. */
    let sd;
    try { sd = await resolvePreview(track); }
    catch (e) { console.warn('[PlayerScreen] обложка недоступна:', e && e.message); sd = { url: null, owned: false, key: null }; }
    if (!alive || mine !== token) { revokeIfOwned(sd); return; }
    if (sd.url) {
      if (img && shownId === track.id && shownKey === sd.key) revokeIfOwned(sd);
      else mountImage(sd.url, sd.owned, track.id, sd.key, true);
      emptyRetries = 0;
    }

    /* 3) Оригинал: резкая замена. Нет оригинала — снимаем размытие. */
    let hi = null;
    try { hi = await resolveHi(track); } catch (_) { hi = null; }
    if (!alive || mine !== token) { revokeIfOwned(hi); return; }
    if (hi && hi.url) {
      if (hi.key !== shownKey) {
        mountImage(hi.url, hi.owned, track.id, hi.key, false);
        console.log('[PlayerScreen] обложка в оригинале:', track.name);
      } else {
        revokeIfOwned(hi);
        setSoft(false);
      }
      emptyRetries = 0;
    } else if (img && shownId === track.id) {
      setSoft(false);
    }

    /* 4) Арта нет вовсе: снимаем картинку прошлого трека.
       Плейсхолдер один не спасал — <img> лежал поверх него. */
    if (!sd.url && !(hi && hi.url)) {
      if (img) {
        console.log('[PlayerScreen] трек без обложки — снимаю арт прошлого:', track.name);
        clearArt();
      } else {
        showPlaceholder(true);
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

  /* ---------- 3D-наклон (внешний wrap; пульс — на внутренней обёртке) ---------- */
  function applyTilt() {
    tiltRaf = 0;
    const e = tiltEvent;
    tiltEvent = null;
    if (!alive || !e || reduce || lowPerf() || e.pointerType === 'touch') return;
    const r = wrap.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    wrap.style.transform =
      'perspective(900px) rotateX(' + (-y * 6).toFixed(2) + 'deg) rotateY(' + (x * 8).toFixed(2) + 'deg) scale(1.012)';
  }

  const onMove = e => {
    if (reduce || lowPerf() || e.pointerType === 'touch') return;
    tiltEvent = e;
    if (!tiltRaf) tiltRaf = requestAnimationFrame(applyTilt);
  };
  const onLeave = () => {
    tiltEvent = null;
    if (tiltRaf) { cancelAnimationFrame(tiltRaf); tiltRaf = 0; }
    wrap.style.transform = '';
  };

  if (wrap && !opts.noTilt) {
    wrap.addEventListener('pointermove', onMove, { passive: true });
    wrap.addEventListener('pointerleave', onLeave, { passive: true });
  }

  showPlaceholder(true);

  // TODO: Future Enhancement — палитра из 2–3 доминант оригинала для ауры.
  return {
    update,
    refresh,
    destroy() {
      alive = false;
      token++;
      clearTimeout(retryTimer);
      retryTimer = 0;
      for (const t of cleanupTimers) clearTimeout(t);
      cleanupTimers.clear();
      if (tiltRaf) { cancelAnimationFrame(tiltRaf); tiltRaf = 0; }
      if (wrap) {
        wrap.removeEventListener('pointermove', onMove);
        wrap.removeEventListener('pointerleave', onLeave);
        wrap.style.transform = '';
      }
      dropImage();
      if (ph && phOwned) ph.remove();
      ph = null;
      host.classList.remove('is-loaded', 'is-empty');
    },
  };
}

export default { createCover };