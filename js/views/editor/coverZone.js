// js/views/editor/coverZone.js
/* ============================================================
   ONYX · Зона обложки редактора v2.
   Обложка — единственный контрол:
   · тап / Enter — выбрать изображение (галерея);
   · удержание (480 мс) / правый клик — меню:
     Заменить · Удалить обложку · Вернуть как в файле.
   Машина состояний keep / replace / remove сохранена —
   намерение уходит писателю как {mode, blob}.
   Кнопок «Заменить»/«Отмена» под карточкой больше нет.
   ============================================================ */
import { icon } from '../../utils/icons.js';
import { sheetMenu, toast } from '../../components/modal.js';

const LONG_PRESS_MS = 480;
const MOVE_CANCEL_PX = 12;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export function createCoverZone({ track, onIntent = () => {} }) {
  let mode = 'keep';            // keep | replace | remove
  let blob = null;              // выбранное изображение (replace)
  let objUrl = null;
  let baseUrl = null;           // обложка «как в файле»
  let pressTimer = 0;
  let longFired = false;
  let startX = 0, startY = 0;

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.className = 'hidden';
  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    if (!/^image\//.test(file.type || '')) { toast('Это не изображение', 'error'); return; }
    if (file.size > MAX_IMAGE_BYTES) { toast('Изображение слишком большое (>25 МБ)', 'error'); return; }
    if (objUrl) { try { URL.revokeObjectURL(objUrl); } catch (_) { /* noop */ } }
    blob = file;
    objUrl = URL.createObjectURL(file);
    mode = 'replace';
    console.log('[CoverZone] выбрана новая обложка:', file.name, file.size, 'Б');
    onIntent();
  });

  function pick() { input.click(); }

  function menu() {
    sheetMenu({
      title: 'Обложка',
      items: [
        { icon: 'folderPlus', label: 'Заменить…', onClick: pick },
        { icon: 'close', label: 'Удалить обложку', danger: true, onClick: () => { mode = 'remove'; onIntent(); } },
        { icon: 'back', label: 'Вернуть как в файле', onClick: () => { mode = 'keep'; blob = null; if (objUrl) { try { URL.revokeObjectURL(objUrl); } catch (_) { /* noop */ } objUrl = null; } onIntent(); } },
      ],
    });
  }

  function clearPress() { if (pressTimer) { clearTimeout(pressTimer); pressTimer = 0; } }

  /* Привязка к живой ячейке обложки внутри превью (после каждого рендера). */
  function bind(coverEl) {
    if (!coverEl) return;
    coverEl.classList.add('ed-cover-live');
    coverEl.classList.toggle('is-replace', mode === 'replace');
    coverEl.classList.toggle('is-remove', mode === 'remove');
    coverEl.setAttribute('role', 'button');
    coverEl.setAttribute('tabindex', '0');
    coverEl.setAttribute('aria-label', 'Обложка: тап — заменить, удержание — меню');
    if (!coverEl.querySelector('.ed-cover-badge')) {
      const badge = document.createElement('span');
      badge.className = 'ed-cover-badge';
      badge.innerHTML = icon('tag') || icon('music');
      coverEl.appendChild(badge);
    }
    coverEl.addEventListener('pointerdown', e => {
      longFired = false;
      startX = e.clientX; startY = e.clientY;
      clearPress();
      pressTimer = setTimeout(() => { longFired = true; menu(); }, LONG_PRESS_MS);
    });
    coverEl.addEventListener('pointermove', e => {
      if (!pressTimer) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > MOVE_CANCEL_PX) clearPress();
    });
    coverEl.addEventListener('pointerup', clearPress);
    coverEl.addEventListener('pointercancel', clearPress);
    coverEl.addEventListener('pointerleave', clearPress);
    coverEl.addEventListener('click', () => {
      if (longFired) { longFired = false; return; }
      pick();
    });
    coverEl.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); }
    });
    coverEl.addEventListener('contextmenu', e => { e.preventDefault(); menu(); });
  }

  return {
    bind,
    pick,
    intent() { return mode === 'replace' ? { mode, blob } : { mode }; },
    changed() { return mode !== 'keep'; },
    previewUrl() { return mode === 'replace' ? objUrl : (mode === 'remove' ? null : baseUrl); },
    setBase(url) { baseUrl = url || null; },
    reset() {
      mode = 'keep'; blob = null;
      if (objUrl) { try { URL.revokeObjectURL(objUrl); } catch (_) { /* noop */ } objUrl = null; }
    },
    destroy() {
      clearPress();
      if (objUrl) { try { URL.revokeObjectURL(objUrl); } catch (_) { /* noop */ } objUrl = null; }
      input.remove();
    },
  };
}

// TODO: Future Enhancement — кроп 1:1 перед встраиванием (обложка всегда квадрат).
export default { createCoverZone };