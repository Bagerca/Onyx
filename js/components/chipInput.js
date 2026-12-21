// js/components/chipInput.js
/* ============================================================
ONYX · Единый чип-инпут (авторы / фиты / альбомы и любые теги).
Меню целиком ведёт components/dropdown.js — здесь только чипы
и правила ввода:
· ФОКУС / КЛИК по полю — меню открывается СРАЗУ, даже без текста;
· Enter / запятая — применить набранное;
· Backspace по пустому полю — снять последний чип;
· Paste «A, B; C» — разбить на несколько тегов;
· blur коммитит набранное МОЛЧА и никогда не открывает меню.
НОВОЕ: ВЫБРАННЫЕ ЧИПЫ БОЛЬШЕ НЕ «ГОЛЫЙ ТЕКСТ».
Раньше аватарку получала только подсказка в меню, а после выбора
чип оставался плоской подписью — визуальная связь с артистом/
альбомом терялась. Теперь каждый чип несёт тот же арт:
· слот .edc-chip-cover резолвится тем же avatar(item), что и меню,
и тем же кэшем coverCache (имя → url|null), поэтому подсказка и
чип не грузят картинку дважды;
· до загрузки / если арта нет — кружок с avatarIcon (user/disc):
чип всегда сохраняет форму и не «прыгает» при докраске;
· запись результата ищет слот по ТЕКУЩЕМУ индексу имени, а не по
индексу на момент запроса — удаление соседнего чипа не красит
чужой слот; параллельные запросы одного имени дедуплицируются.
НОВОЕ: ТАП ПО ЧИПУ КОПИРУЕТ ИМЯ.
Чип разделён на две настоящие кнопки: .edc-chip-main (копировать)
и .edc-chip-rm (убрать, data-rm прежний). Копирование — общим
helpers.copyText (clipboard API → execCommand fallback), тост +
галочка-вспышка на самом чипе. Клик по чипу НЕ открывает меню и
не уводит фокус в поле — этим владеет stopPropagation.
ИЗМЕНЕНО (партия U1b): локальный Set таймеров вспышки заменён
ОБЩИМ utils/timers.js (гейт alive передан как isAlive); destroy
гасит вспышки одним clear(). Поведение и классы 1:1.
============================================================ */
import { icon } from '../utils/icons.js';
import { esc, copyText } from '../utils/helpers.js';
import { toast } from './modal.js';
import { t } from '../utils/strings.js';
import { createDropdown } from './dropdown.js';
import { createTimers } from '../utils/timers.js';

const COPIED_FLASH_MS = 1000;

export function chipInput({
  placeholder = '',
  label = '',
  values = [],
  suggest = () => [],
  onChange = () => {},
  boundary = '.ed-scroll',
  avatar = null,
  avatarIcon = 'user',
}) {
  const el = document.createElement('div');
  el.className = 'edc';
  el.innerHTML = `<div class="edc-box" data-box></div><div class="edc-menu hidden" data-menu role="listbox" aria-label="${esc(label || placeholder)}"></div>`;
  const box = el.querySelector('[data-box]');
  const menu = el.querySelector('[data-menu]');
  const input = document.createElement('input');
  input.className = 'edc-input';
  input.type = 'text';
  input.placeholder = placeholder;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('enterkeyhint', 'done');
  input.setAttribute('aria-label', label || placeholder);
  box.appendChild(input);

  let vals = [...values];
  let alive = true;
  let paintToken = 0;
  const coverCache = new Map();   // name → url | null (нет аватара)
  const coverPending = new Set(); // name → запрос в полёте (дедуп)
  /* Единый реестр таймеров вспышки копирования. */
  const timers = createTimers({ label: 'ChipInput', isAlive: () => alive });

  const dd = createDropdown({
    root: el,
    anchor: box,
    menu,
    boundary,
    maxH: 288,
    renderItem: (m, active) => `
<button type="button" class="edc-opt${active ? ' is-active' : ''}" role="option" aria-selected="${active}">
<span class="edc-opt-cover" aria-hidden="true">${icon(avatarIcon)}</span>
<span class="edc-opt-name">${esc(m.name)}</span>
${m.isNew ? '<span class="edc-opt-new">новый</span>' : `<span class="edc-opt-count">${m.count}</span>`}
</button>`,
    onPick: m => { commit(m.name); input.focus(); },
    canOpen: () => alive && document.activeElement === input,
    onRender: (items, list) => {
      if (!avatar || !alive) return;
      const mine = ++paintToken;
      items.forEach((it, i) => {
        const slot = list.querySelector(`[data-dd-i="${i}"] .edc-opt-cover`);
        if (!slot) return;
        const cached = coverCache.get(it.name);
        if (cached) { slot.innerHTML = `<img src="${cached}" alt="">`; return; }
        if (cached === null) return;
        resolveAvatar(it.name).then(url => {
          if (!alive || mine !== paintToken || !url) return;
          const el2 = list.querySelector(`[data-dd-i="${i}"] .edc-opt-cover`);
          if (el2) el2.innerHTML = `<img src="${url}" alt="">`;
        });
      });
    },
  });

  /* ---------- общий резолв арта (чипы + подсказки) ---------- */
  function resolveAvatar(name) {
    if (!avatar) return Promise.resolve(null);
    const hit = coverCache.get(name);
    if (hit !== undefined) return Promise.resolve(hit);
    if (coverPending.has(name)) return Promise.resolve(null);
    coverPending.add(name);
    return Promise.resolve()
      .then(() => avatar({ name }))
      .then(url => {
        coverPending.delete(name);
        coverCache.set(name, url || null);
        return url || null;
      })
      .catch(e => {
        coverPending.delete(name);
        coverCache.set(name, null);
        console.warn('[ChipInput] avatar', name, e && e.message);
        return null;
      });
  }
  function setChipArt(slot, url) {
    slot.innerHTML = `<img src="${url}" alt="">`;
    slot.classList.add('has-art');
  }
  /* Докраска чипов: пишем в слот ТЕКУЩЕГО индекса этого имени. */
  function paintChipCovers() {
    if (!avatar || !alive) return;
    vals.forEach((name, i) => {
      const slot = box.querySelector(`[data-chip-cover="${i}"]`);
      if (!slot) return;
      const hit = coverCache.get(name);
      if (hit) { setChipArt(slot, hit); return; }
      if (hit === null) return;
      resolveAvatar(name).then(url => {
        if (!alive || !url) return;
        const idx = vals.indexOf(name);
        if (idx < 0) return;
        const now = box.querySelector(`[data-chip-cover="${idx}"]`);
        if (now) setChipArt(now, url);
      });
    });
  }

  function emit() { try { onChange([...vals]); } catch (e) { console.error('[ChipInput] onChange', e); } }

  function renderChips() {
    box.querySelectorAll('.edc-chip').forEach(n => n.remove());
    vals.forEach((v, i) => {
      const c = document.createElement('span');
      c.className = 'edc-chip';
      c.innerHTML = `
<button type="button" class="edc-chip-main" data-copy="${i}" title="${esc(t('editor.chipCopyHint', { name: v }))}">
<span class="edc-chip-cover" data-chip-cover="${i}" aria-hidden="true">${icon(avatarIcon)}</span>
<span class="edc-chip-name">${esc(v)}</span>
<span class="edc-chip-done" aria-hidden="true">${icon('check')}</span>
</button>
<button type="button" class="edc-chip-rm" data-rm="${i}" aria-label="${esc(t('editor.chipRemove', { name: v }))}">${icon('close')}</button>`;
      box.insertBefore(c, input);
    });
    input.placeholder = vals.length ? '' : placeholder;
    paintChipCovers();
  }

  function refresh() {
    if (!alive) return;
    let list = [];
    try { list = suggest(input.value.trim(), vals) || []; }
    catch (e) { console.error('[ChipInput] suggest', e); list = []; }
    dd.setItems(list, { active: -1 });
  }
  function commit(name) {
    const n = String(name || '').replace(/\s+/g, ' ').trim();
    input.value = '';
    dd.close();
    if (!n) return false;
    if (vals.some(v => v.toLowerCase() === n.toLowerCase())) return false;
    vals.push(n);
    renderChips();
    emit();
    return true;
  }
  function removeAt(i) {
    if (i < 0 || i >= vals.length) return;
    vals.splice(i, 1);
    dd.close();
    renderChips();
    emit();
  }

  /* ---------- тап по чипу = копировать имя ---------- */
  async function copyChip(i, btn) {
    const name = vals[i];
    if (!name) return;
    const ok = await copyText(name);
    if (!alive) return;
    toast(ok ? t('editor.chipCopied', { name }) : t('editor.chipCopyFail'), ok ? 'success' : 'warning', 2200);
    console.log('[ChipInput] копирование имени:', name, ok ? 'ok' : 'fail');
    if (!ok || !btn) return;
    btn.classList.add('is-copied');
    timers.later(() => {
      try { btn.classList.remove('is-copied'); } catch (_) { /* noop */ }
    }, COPIED_FLASH_MS);
  }

  box.addEventListener('click', e => {
    const rm = e.target.closest('[data-rm]');
    if (rm) { e.stopPropagation(); removeAt(Number(rm.dataset.rm)); input.focus(); return; }
    const cp = e.target.closest('[data-copy]');
    if (cp) { e.stopPropagation(); copyChip(Number(cp.dataset.copy), cp); return; }
    input.focus();
    refresh();           // клик по полю открывает топ даже без текста
  });
  input.addEventListener('input', refresh);
  input.addEventListener('focus', refresh);
  input.addEventListener('click', refresh);
  input.addEventListener('keydown', e => {
    if (e.key === ',') { e.preventDefault(); commit(input.value); return; }
    if (e.key === 'Backspace' && !input.value && vals.length) { e.preventDefault(); removeAt(vals.length - 1); return; }
    if (dd.handleKey(e, refresh)) e.preventDefault();
  });
  input.addEventListener('paste', e => {
    const text = ((e.clipboardData || window.clipboardData) && (e.clipboardData || window.clipboardData).getData('text')) || '';
    if (!/[,;\n]/.test(text)) return;
    e.preventDefault();
    text.split(/[,;\n]+/).forEach(p => commit(p));
  });
  /* Тихий коммит: меню НЕ открывает. */
  input.addEventListener('blur', () => {
    setTimeout(() => {
      if (!alive) return;
      if (!el.contains(document.activeElement)) {
        if (input.value.trim()) commit(input.value);
        dd.close();
      }
    }, 120);
  });

  renderChips();

  return {
    el,
    get values() { return [...vals]; },
    set(v) { vals = [...(v || [])]; renderChips(); },
    add(name) { return commit(name); },
    focus() { input.focus(); },
    refresh,
    destroy() {
      alive = false;
      paintToken++;
      timers.clear();
      coverPending.clear();
      dd.destroy();
    },
  };
}
// TODO: Future Enhancement — drag-to-reorder чипов (порядок = вклад авторов).
export default { chipInput };