// js/components/shaderTransition/prefs.js
/* ============================================================
ONYX · Shader Image Transition · ПЕРСИСТ ВЫБОРА И ТЕМПА.
Ключ 'onyx.coverShader' НЕ менялся — сохранённый выбор прошлых
сессий продолжает работать. Добавлен аддитивный ключ темпа.

· readPref/savePref   — выбранный эффект (валидация по реестру,
                        'none' = без шейдера разрешён);
· readSpeed/saveSpeed — общий множитель длительности 0.5…2.0
                        (одна цифра на все эффекты: авторский
                        тайминг каждого сохраняется);
· FX_EVENT            — window-событие 'onyx:coverfx'. Живые
                        инстансы (плеер и превью в настройках)
                        слышат смену выбора и перестраиваются
                        без перемонтирования.

ЗАЩИТА ОТ ПЕТЛИ: событие шлётся ТОЛЬКО при реальном изменении
значения, а обработчик в фасаде применяет эффект БЕЗ записи —
два инстанса не могут раскачать друг друга.

Никогда не бросает: приватный режим/квота localStorage дают
дефолт, приложение живёт дальше.
============================================================ */
import { SHADER_EFFECTS, DEFAULT_EFFECT, NO_EFFECT, isSelectable, selectableEffects } from './effects.js';

export const SHADER_PREF_KEY = 'onyx.coverShader';
export const SHADER_SPEED_KEY = 'onyx.coverShaderSpeed';
export const FX_EVENT = 'onyx:coverfx';
export const SPEED_MIN = 0.5;
export const SPEED_MAX = 2.0;

const clampSpeed = v => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(SPEED_MAX, Math.max(SPEED_MIN, Math.round(n * 100) / 100));
};

function emit(detail) {
  try { window.dispatchEvent(new CustomEvent(FX_EVENT, { detail })); }
  catch (_) { /* noop */ }
}

export function readPref() {
  try {
    const v = localStorage.getItem(SHADER_PREF_KEY);
    return isSelectable(v) ? v : DEFAULT_EFFECT;
  } catch (_) { return DEFAULT_EFFECT; }
}

/** @returns {boolean} true — значение изменилось (и событие ушло). */
export function savePref(name) {
  const n = isSelectable(name) ? name : DEFAULT_EFFECT;
  let changed = true;
  try {
    changed = localStorage.getItem(SHADER_PREF_KEY) !== n;
    localStorage.setItem(SHADER_PREF_KEY, n);
  } catch (_) { /* приватный режим — живём в памяти сессии */ }
  if (changed) emit({ effect: n, speed: readSpeed() });
  return changed;
}

export function readSpeed() {
  try { return clampSpeed(localStorage.getItem(SHADER_SPEED_KEY)); }
  catch (_) { return 1; }
}

/** @returns {boolean} true — значение изменилось (и событие ушло). */
export function saveSpeed(value) {
  const v = clampSpeed(value);
  let changed = true;
  try {
    changed = clampSpeed(localStorage.getItem(SHADER_SPEED_KEY)) !== v;
    localStorage.setItem(SHADER_SPEED_KEY, String(v));
  } catch (_) { /* noop */ }
  if (changed) emit({ effect: readPref(), speed: v });
  return changed;
}

/* Отладочный/внешний хук: живой инстанс подхватит значение по событию. */
try {
  window.__ONYX_COVER_FX__ = {
    get effects() { return selectableEffects(); },
    get programs() { return Object.keys(SHADER_EFFECTS); },
    get pref() { return readPref(); },
    get speed() { return readSpeed(); },
    none: NO_EFFECT,
    set(name) { return savePref(String(name || '')); },
    setSpeed(v) { return saveSpeed(v); },
  };
} catch (_) { /* noop */ }

export default {
  SHADER_PREF_KEY, SHADER_SPEED_KEY, FX_EVENT, SPEED_MIN, SPEED_MAX,
  readPref, savePref, readSpeed, saveSpeed,
};