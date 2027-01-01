// js/views/player/coverImage.js
/* ============================================================
ONYX · Обложка плеера · ЖИЗНЕННЫЙ ЦИКЛ КАРТИНКИ.
ЕДИНСТВЕННЫЙ писатель img/ownUrl/shownId/shownKey — лестница
(cover.js) читает субъект только через геттеры и не трогает DOM
картинки напрямую.

ИЗМЕНЕНО (ФИКС «В КОНЦЕ ПЕРЕХОДА НА МИЛЛИСЕКУНДУ ВИДНА ОБЛОЖКА
ПРОШЛОГО ТРЕКА», парная правка с фасадом shaderTransition):
проявление нового img после шейдера теперь ГАРАНТИРОВАННО
коммитится раньше, чем снимается канвас:
· will-change:auto ПЕРЕД opacity — opacity перестаёт быть
  compositor-свойством и красится main-thread'ом в том же
  коммите, что и любое изменение DOM (никакого отставания
  слоя на кадр);
· transition:none + opacity:1 — мгновенно, без 460ms фейда;
· канвас снимает фасад через ДВА кадра ПОСЛЕ этого проявления
  (последний кадр шейдера равен новому арту — шва нет).
Старая обложка убирается через 40 мс: к тому моменту новый img
уже непрозрачен и лежит ВЫШЕ неё в DOM — проступить не может.

ПРОТОКОЛ (остальное перенесено дословно, инварианты прежних
фиксов):
1) shader.cancel() ДО переназначения img: onFinish(false)
   вытесненного перехода отрабатывает, пока img === его цель,
   и его cleanupPrev честно убирает СВОЮ предыдущую картинку;
2) flushPrev: в полёте ровно одна уборка поколения N-1;
   поколение N-2 смывается сразу при новом монтаже/очистке;
3) onFinish(done=true) проявляет img САМ, не через reveal()
   (reveal закрыт settled=true); done=false — честный кроссфейд;
4) повторный onload (complete-картинка + событие) гасится
   guard'ом settled в самом начале обработчика;
5) откат к прежней картинке при ошибке — только внутри ТОГО ЖЕ
   трека и только если prev ещё isConnected;
6) трек без обложки: clear() снимает арт и ключи прошлого трека.

Контракт: createCoverImage({ host, placeholder, shader,
allowShader, hooks: { onRetry(id) } }) → {
  mount(url, owned, id, key, soft), setSoft(on), clear(),
  clearKey(), resetRetries(), destroy(),
  геттеры img / shownId / shownKey }.
Счётчик error-retry живёт здесь; ТАЙМЕР повтора — единый слот
оркестратора (hooks.onRetry). shader и placeholder
ИНЪЕКТИРУЮТСЯ — обратных зависимостей нет, циклов не возникает.
============================================================ */
import perf from '../../utils/perf.js';
import { createTimers } from '../../utils/timers.js';
import { revokeUrl } from './coverSource.js';

const MAX_ERROR_RETRIES = 1;
const CROSSFADE_MS = 460;

const NOOP = {
  mount() {}, setSoft() {}, clear() {}, clearKey() {}, resetRetries() {}, destroy() {},
  get img() { return null; },
  get shownId() { return null; },
  get shownKey() { return null; },
};

export function createCoverImage({ host, placeholder, shader, allowShader = true, hooks = {} } = {}) {
  if (!host || !placeholder || !shader) {
    console.warn('[PlayerCover] coverImage: host/placeholder/shader не переданы — модуль не смонтирован');
    return NOOP;
  }
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let alive = true;
  let img = null, ownUrl = null;
  let shownId = null, shownKey = null;
  let errorRetries = 0;
  /* Уборка предыдущего <img> незавершённого перехода (поколение N-1):
     ровно одна в полёте; смывается при новом монтаже/очистке/destroy. */
  let flushPrev = null;
  /* Единый реестр таймеров кроссфейда (уборка предыдущего <img>). */
  const cleanupTimers = createTimers({ label: 'PlayerCover', isAlive: () => alive });

  function runFlushPrev() {
    if (!flushPrev) return;
    const f = flushPrev;
    flushPrev = null;
    f();
  }

  function dropImage() {
    runFlushPrev();
    if (img) { img.onload = null; img.onerror = null; img.remove(); img = null; }
    revokeUrl(ownUrl);
    ownUrl = null;
  }

  /** Пустое состояние: ни чужой картинки, ни ключа прошлого трека. */
  function clear() {
    dropImage();
    shownId = null;
    shownKey = null;
  }

  /* Мягкое ожидание оригинала: размываем SD, а не растягиваем резкость. */
  function setSoft(on) {
    if (!img) return;
    const soft = !!on && !reduce && !perf.isLow();
    img.style.filter = soft ? 'blur(16px) saturate(1.05)' : '';
    img.style.transform = soft ? 'translateZ(0) scale(1.08)' : 'translateZ(0)';
  }

  /* ---------- монтаж с кроссфейдом / шейдер-переходом ---------- */
  function mount(url, owned, id, key, soft = false) {
    const prevImg = img, prevOwn = ownUrl, prevId = shownId;
    /* Откат к прежней картинке допустим только внутри того же трека. */
    const sameSubject = prevId === id;
    /* Вытесненный переход финализируем ДО переназначения img: его
       onFinish(false) отработает, пока img === его цель, и честно уберёт
       СВОЮ предыдущую картинку (фикс утечки «HI во время шейдера»). */
    shader.cancel();
    /* Поколение N-2 больше не нужно ни как база кроссфейда, ни как
       текстура — смываем сразу; в полёте остаётся ровно один prev. */
    runFlushPrev();
    /* Шейдер — только между РАЗНЫМИ живыми треками и при живом GL. */
    const wantShader = !!prevImg && prevImg.isConnected && prevId !== id &&
      !reduce && !perf.isLow() &&
      shader.available && allowShader;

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
    host.appendChild(el);
    if (soft) setSoft(true);

    let settled = false;
    let prevDone = false;
    const cleanupPrev = () => {
      if (prevDone) return;
      prevDone = true;
      if (flushPrev === cleanupPrev) flushPrev = null;
      if (prevImg) { prevImg.onload = null; prevImg.onerror = null; prevImg.remove(); }
      revokeUrl(prevOwn);
    };
    flushPrev = cleanupPrev;

    const reveal = () => {
      if (settled) return;
      settled = true;
      if (!alive || img !== el) { el.remove(); if (owned) revokeUrl(url); return; }
      requestAnimationFrame(() => { if (img === el) el.style.opacity = '1'; });
      placeholder.show(false);
      errorRetries = 0;
      cleanupTimers.later(cleanupPrev, CROSSFADE_MS + 40);
    };
    const fail = reason => {
      if (settled) return;
      settled = true;
      el.remove();
      if (owned) revokeUrl(url);
      if (!alive || img !== el) return;
      console.warn('[PlayerCover] обложка не загрузилась (' + reason + '):', id);
      if (sameSubject && prevImg && prevImg.isConnected) {
        /* Тот же трек, прежняя ступень качества — откат без мигания.
           isConnected: во время шейдер-перехода prev уже убран. */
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
        /* Таймер повтора — единый слот оркестратора (как в исходнике). */
        try { hooks.onRetry(id); } catch (e) { console.warn('[PlayerCover] onRetry', e && e.message); }
      }
    };
    el.onload = () => {
      /* complete-картинка может дать и синхронный вызов, и событие —
         повторная обработка (и двойной старт шейдера) невозможна. */
      if (settled) return;
      if (!(el.naturalWidth > 0)) { fail('naturalWidth=0'); return; }
      if (wantShader) {
        const ok = shader.transition(prevImg, el, {
          onFinish: done => {
            if (!alive || img !== el) return;   // вытеснен — уборку сделал cancel-протокол
            if (done) {
              /* ФИКС_FLASH: проявление ЗДЕСЬ, не через reveal() (он
                 закрыт settled=true). will-change:auto снимает
                 compositor-анимацию opacity — значение красится
                 main-thread'ом в том же коммите; transition:none
                 убирает 460ms фейд. Фасад снимет канвас через два
                 кадра ПОСЛЕ этого — последний кадр шейдера равен
                 новому арту, шва и вспышки старой обложки нет. */
              el.style.willChange = 'auto';
              el.style.transition = 'none';
              el.style.opacity = '1';
              placeholder.show(false);
              errorRetries = 0;
              cleanupTimers.later(cleanupPrev, 40);
              console.log('[PlayerCover] шейдер завершён → арт трека:', id);
            } else {
              /* Отмена/сбой GL — честный кроссфейд прежним путём:
                 prev живёт до конца фейда, фон не проваливается. */
              el.style.opacity = '1';
              placeholder.show(false);
              errorRetries = 0;
              cleanupTimers.later(cleanupPrev, CROSSFADE_MS + 40);
            }
          },
        });
        if (ok) {
          settled = true;   // reveal/fail больше не вмешиваются — владеет шейдер
          console.log('[PlayerCover] шейдер-переход между треками:', prevId, '→', id);
          return;
        }
      }
      reveal();
    };
    el.onerror = () => fail('onerror');
    el.src = url;
    if (el.complete && el.naturalWidth > 0) el.onload();
  }

  return {
    mount,
    setSoft,
    clear,
    /** refresh(): лестница обязана пересверить ступень качества. */
    clearKey() { shownKey = null; },
    /** Смена трека: лимит error-повторов начинается заново. */
    resetRetries() { errorRetries = 0; },
    get img() { return img; },
    get shownId() { return shownId; },
    get shownKey() { return shownKey; },
    destroy() {
      if (!alive) return;
      alive = false;
      cleanupTimers.clear();
      dropImage();
    },
  };
}

export default { createCoverImage };