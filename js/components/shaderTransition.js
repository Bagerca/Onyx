// js/components/shaderTransition.js
/* ============================================================
ONYX · Shader Image Transition — ФАСАД + ДРАЙВЕР ПЕРЕХОДА.
Подмодули:
shaderTransition/effects.js  реестр + GLSL (новый шейдер = одна запись)
shaderTransition/gl.js       контекст/программы/текстуры/кадр
shaderTransition/prefs.js    ключи, read/save выбора и темпа, событие
Здесь только жизненный цикл перехода: rAF, easing, свип
P_START..P_END, finish/cancel-протокол, setEffect.

ПРОТОКОЛ ЗАВЕРШЕНИЯ (фикс «в конце перехода видна обложка прошлого
трека» сохранён ДОСЛОВНО):
1) onFinish зовётся ПЕРВЫМ — потребитель мгновенно проявляет img;
2) канвас снимается через ДВА кадра rAF (последний кадр шейдера равен
   новой обложке, поэтому лишние кадры невидимы);
3) отложенное снятие уважает новый переход и размонтирование.
Для отмены/сбоя (ok=false) тот же порядок — честный кроссфейд.

ИЗМЕНЕНО (ВЫБОР ЭФФЕКТА В НАСТРОЙКАХ):
· NO_EFFECT ('none') — выбираемый «без шейдера»: available=false и
  transition() возвращает false ДО любой GL-работы, плеер делает
  обычный кроссфейд. Ни контекст, ни программы не создаются;
· длительность = авторский timing эффекта × общий множитель темпа
  из настроек (readSpeed читается на каждый переход — правка темпа
  применяется сразу, без пересборки программы);
· applyEffect(name) — внутреннее применение БЕЗ записи; setEffect —
  публичное (валидация + персист + применение). Обработчик события
  'onyx:coverfx' зовёт именно applyEffect, поэтому два живых
  инстанса (плеер и превью настроек) синхронны и не зацикливаются;
· слушатель события снимается в destroy — утечки между экранами нет.

ПУБЛИЧНЫЙ КОНТРАКТ СОХРАНЁН: mountShader(host) → { available, effect,
effects, setEffect, transition, cancel, destroy }; прежние реэкспорты
SHADER_EFFECTS и SHADER_PREF_KEY на месте (новые — аддитивно).
transition(fromImg, toImg, { onFinish }) → boolean:
· true  — переход пошёл; onFinish(true) по завершении,
  onFinish(false) при отмене/сбое (вызывающий делает кроссфейд);
· false — шейдер недоступен/выключен/не собрался (честный fallback).
cancel() идемпотентен: rAF снят, текстуры удалены, onFinish(false).

СВИП С ЗАПАСОМ ЗА ОБА КРАЯ: eased-прогресс отображается в
[P_START, P_END] = [−0.5, 1.5]; bell = sin(π·t).
ИНВАРИАНТЫ: один контекст на экран; канвас в хосте только на время
перехода (в покое ноль GL-работы и ноль rAF); URL картинок принадлежат
конвейеру обложек — модуль их НЕ трогает.
============================================================ */
import {
  SHADER_EFFECTS, DEFAULT_EFFECT, NO_EFFECT, isSelectable, selectableEffects,
} from './shaderTransition/effects.js';
import {
  SHADER_PREF_KEY, SHADER_SPEED_KEY, FX_EVENT,
  readPref, savePref, readSpeed, saveSpeed,
} from './shaderTransition/prefs.js';
import { createGlRenderer } from './shaderTransition/gl.js';

/* Публичные реэкспорты: прежние + аддитивные для карточки настроек. */
export {
  SHADER_EFFECTS, SHADER_PREF_KEY, SHADER_SPEED_KEY,
  DEFAULT_EFFECT, NO_EFFECT, readPref, savePref, readSpeed, saveSpeed,
};

const MIN_DURATION_MS = 200;
/* Свип с запасом: края гарантированно чистые для всех эффектов реестра. */
const P_START = -0.5;
const P_END = 1.5;

export function mountShader(host) {
  const NOOP = {
    available: false,
    get effect() { return readPref(); },
    get effects() { return selectableEffects(); },
    setEffect(name) { return savePref(name); },
    transition() { return false; },
    cancel() {},
    destroy() {},
  };

  if (!host) {
    console.warn('[ShaderCover] host не передан — переходы отключены');
    return NOOP;
  }

  let alive = true;
  let effectName = readPref();
  let current = null;   // { raf, texA, texB, onFinish }

  /* Завершение/отмена текущего перехода: ровно один onFinish.
     ПОРЯДОК (фикс_flash): сначала потребитель проявляет img,
     канвас уходит через два кадра и только если никто новый
     не занял сцену. */
  function finish(ok) {
    const c = current;
    if (!c) return;
    current = null;
    if (c.raf) { cancelAnimationFrame(c.raf); c.raf = 0; }
    glr.dropTexture(c.texA);
    glr.dropTexture(c.texB);
    try { c.onFinish(!!ok); } catch (e) { console.warn('[ShaderCover] onFinish', e && e.message); }
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (alive && !current) glr.hide();
      });
    });
  }

  const glr = createGlRenderer(host, {
    onLost: () => {
      console.warn('[ShaderCover] WebGL-контекст потерян — перехожу на кроссфейд');
      finish(false);
    },
  });

  function readyImg(img) {
    return !!img && img.isConnected !== false && img.naturalWidth > 0;
  }

  /** Применение эффекта БЕЗ персиста (зовётся и из события синхронизации). */
  function applyEffect(name) {
    if (!isSelectable(name) || name === effectName) return false;
    finish(false);
    effectName = name;
    if (name === NO_EFFECT) {
      console.log('[ShaderCover] шейдер выключен — обычный кроссфейд');
      return true;
    }
    if (glr.ready) {
      try {
        glr.rebuild(name);
      } catch (e) {
        console.warn('[ShaderCover] программа не собралась, откат на', DEFAULT_EFFECT, e && e.message);
        effectName = DEFAULT_EFFECT;
        try { glr.rebuild(DEFAULT_EFFECT); } catch (_) { glr.markLost(); }
      }
    }
    return true;
  }

  function transition(fromImg, toImg, { onFinish = () => {} } = {}) {
    if (!alive || effectName === NO_EFFECT) return false;
    if (!readyImg(fromImg) || !readyImg(toImg)) return false;
    const built = glr.ensure(effectName);
    if (!built) return false;
    effectName = built;   // ensure мог упасть на дефолт — синхронизируем имя
    finish(false);        // предыдущий переход (если был) — честная отмена

    const def = SHADER_EFFECTS[effectName] || SHADER_EFFECTS[DEFAULT_EFFECT];
    const speed = readSpeed();
    const dur = Math.max(MIN_DURATION_MS, Math.round((Number(def.duration) || 680) * speed));

    let texA = null;
    let texB = null;
    try {
      texA = glr.makeTexture(fromImg, 0);
      texB = glr.makeTexture(toImg, 1);
    } catch (e) {
      console.warn('[ShaderCover] текстура не создана (taint/память) — кроссфейд:', e && e.message);
      glr.dropTexture(texA);
      glr.dropTexture(texB);
      return false;
    }

    const resA = [fromImg.naturalWidth, fromImg.naturalHeight];
    const resB = [toImg.naturalWidth, toImg.naturalHeight];

    glr.size();
    try { glr.draw(P_START, 0, 0, resA, resB); }   // первый кадр — чистый from
    catch (e) {
      console.warn('[ShaderCover] первый кадр не отрисован — кроссфейд:', e && e.message);
      glr.dropTexture(texA);
      glr.dropTexture(texB);
      return false;
    }
    glr.show();

    const t0 = performance.now();
    const c = { raf: 0, texA, texB, onFinish };
    current = c;

    const step = () => {
      c.raf = 0;
      if (!alive || current !== c) return;
      if (glr.lost) { finish(false); return; }
      const t = Math.min(1, (performance.now() - t0) / dur);
      const ease = t * t * (3 - 2 * t);                 // smoothstep-easing
      const p = P_START + ease * (P_END - P_START);     // свип с запасом за оба края
      const bell = Math.sin(Math.PI * t);               // 0 → 1 → 0
      try {
        glr.size();
        glr.draw(p, (performance.now() - t0) / 1000, bell, resA, resB);
      } catch (e) {
        console.warn('[ShaderCover] кадр упал — финализирую:', e && e.message);
        finish(false);
        return;
      }
      if (t >= 1) { finish(true); return; }
      c.raf = requestAnimationFrame(step);
    };
    c.raf = requestAnimationFrame(step);
    console.log('[ShaderCover] переход:', effectName, dur + 'мс (темп ×' + speed + ')');
    return true;
  }

  /** Публичный выбор: валидация + персист + применение. */
  function setEffect(name) {
    const n = String(name || '');
    if (!isSelectable(n)) {
      console.warn('[ShaderCover] неизвестный эффект:', n, '· доступны:', selectableEffects().join(', '));
      return false;
    }
    const changed = n !== effectName;
    savePref(n);
    applyEffect(n);
    if (changed) console.log('[ShaderCover] эффект переключён:', effectName);
    return true;
  }

  /* Синхронизация живых инстансов (настройки ↔ плеер). Применяем БЕЗ
     записи: savePref шлёт событие только при реальной смене, петли нет. */
  const onPref = e => {
    const d = e && e.detail;
    const name = d && d.effect;
    if (typeof name === 'string' && isSelectable(name)) applyEffect(name);
  };
  window.addEventListener(FX_EVENT, onPref);

  return {
    get available() { return alive && !glr.lost && effectName !== NO_EFFECT; },
    get effect() { return effectName; },
    get effects() { return selectableEffects(); },
    setEffect,
    transition,
    cancel() { finish(false); },
    destroy() {
      if (!alive) return;
      alive = false;
      window.removeEventListener(FX_EVENT, onPref);
      finish(false);
      glr.destroy();
      console.log('[ShaderCover] размонтирован, GL-ресурсы освобождены');
    },
  };
}

// TODO: Future Enhancement — превью-пары из реальных обложек библиотеки.
export default { mountShader, SHADER_EFFECTS, SHADER_PREF_KEY, DEFAULT_EFFECT, NO_EFFECT };