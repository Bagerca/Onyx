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
ВЫБРАННЫЕ ЧИПЫ НЕСУТ АРТ (тот же резолвер, что и подсказки).
ТАП ПО ЧИПУ КОПИРУЕТ ИМЯ (.edc-chip-main), крестик удаляет
(.edc-chip-rm, data-rm прежний).
ИЗМЕНЕНО (партия U1b): таймеры вспышки — общий utils/timers.js.
ИЗМЕНЕНО (ФИКС «в выпадающем списке иногда не прогружаются
аватарки авторов и альбомов»). Прежний конвейер терял арт по
четырём независимым причинам — все четыре устранены:
1) ДЕДУП ВОЗВРАЩАЛ null ВМЕСТО РАБОТЫ. resolveAvatar() на имя,
   которое уже грузилось (coverPending), отдавал
   Promise.resolve(null). Вызывающий видел «арта нет» и НЕ
   рисовал ничего; дорисовать мог только инициатор запроса.
   Теперь in-flight Promise ОБЩИЙ (coverJobs): все потребители
   ждут одну работу и все красят результат.
2) ГЛОБАЛЬНЫЙ paintToken СБРАСЫВАЛСЯ НА КАЖДЫЙ КЛЮК. dropdown
   пересобирает innerHTML на каждый input/focus/click, а токен
   инвалидировал ВСЕ незавершённые покраски прошлого рендера.
   Быстрый набор → готовый арт приходил к уже «устаревшему»
   токену и выбрасывался, а новый рендер получал null из п.1.
   Токен удалён: покраска адресная и переживает перерисовки.
3) АДРЕСАЦИЯ ПО ИНДЕКСУ. Слот искался как [data-dd-i="i"], где i —
   индекс НА МОМЕНТ ЗАПРОСА. После фильтрации списка тот же
   индекс указывает на другой пункт. Теперь у пункта есть
   data-dd-name, у чипа data-chip-name, и покраска идёт ПО ИМЕНИ
   во ВСЕ живые слоты (меню + чипы) — индекс больше не важен.
4) ВЕЧНЫЙ НЕГАТИВНЫЙ КЭШ. null (обложка ещё не извлечена очередью
   скана, индекс картинок не построен, файл недоступен)
   кэшировался навсегда — аватар не появлялся до перезахода на
   экран. Теперь негатив живёт AVATAR_NEGATIVE_TTL и перезапрашивается
   (до AVATAR_MAX_TRIES), в том числе по таймеру, пока меню открыто.
ДОПОЛНИТЕЛЬНО: само-лечение битых blob-URL. Кэш URL жил всё время
экрана, а LRU обложек/аватаров отзывает URL через grace-окно —
<img> начинал отдавать ERR_FILE_NOT_FOUND и слот выглядел пустым.
error слушается в capture-фазе (как в trackList): слот возвращается
к иконке-плейсхолдеру, запись кэша сбрасывается, арт перезапрашивается.
Плейсхолдер-иконка остаётся на месте до успешной загрузки, поэтому
пустого квадрата не бывает ни в одном состоянии.
Классы, data-атрибуты, тексты и поведение ввода сохранены 1:1;
data-dd-name / data-chip-name — аддитивные (CSS их не использует).
============================================================ */
import { icon } from '../utils/icons.js';
import { esc, copyText, cssEscape } from '../utils/helpers.js';
import { toast } from './modal.js';
import { t } from '../utils/strings.js';
import { createDropdown } from './dropdown.js';
import { createTimers } from '../utils/timers.js';

const COPIED_FLASH_MS = 1000;
/* Негативный результат («арта пока нет») протухает — очередь скана
   могла извлечь обложку уже после первого запроса. */
const AVATAR_NEGATIVE_TTL = 4000;
const AVATAR_MAX_TRIES = 4;
const AVATAR_RETRY_MS = 1200;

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

  /* name → { url|null, at, tries } */
  const coverCache = new Map();
  /* name → Promise<url|null> — ОБЩАЯ работа на имя (дедуп). */
  const coverJobs = new Map();
  let retryPending = false;

  /* Единый реестр таймеров (вспышка копирования + повтор арта). */
  const timers = createTimers({ label: 'ChipInput', isAlive: () => alive });

  const dd = createDropdown({
    root: el,
    anchor: box,
    menu,
    boundary,
    maxH: 288,
    renderItem: (m, active) => `
<button type="button" class="edc-opt${active ? ' is-active' : ''}" role="option" aria-selected="${active}" data-dd-name="${esc(m.name)}">
<span class="edc-opt-cover" aria-hidden="true">${icon(avatarIcon)}</span>
<span class="edc-opt-name">${esc(m.name)}</span>
${m.isNew ? '<span class="edc-opt-new">новый</span>' : `<span class="edc-opt-count">${m.count}</span>`}
</button>`,
    onPick: m => { commit(m.name); input.focus(); },
    canOpen: () => alive && document.activeElement === input,
    onRender: items => { paintMenu(items); },
  });

  /* ---------- кэш арта ---------- */
  /** undefined = можно перезапросить; null = свежий негатив/лимит. */
  function readCache(name) {
    const hit = coverCache.get(name);
    if (!hit) return undefined;
    if (hit.url) return hit.url;
    if (hit.tries >= AVATAR_MAX_TRIES) return null;
    if (Date.now() - hit.at < AVATAR_NEGATIVE_TTL) return null;
    return undefined;
  }

  function remember(name, url) {
    const prev = coverCache.get(name);
    const tries = url ? 0 : ((prev && prev.tries) || 0) + 1;
    coverCache.set(name, { url: url || null, at: Date.now(), tries });
  }

  /** Общий резолв: конкурентные вызовы одного имени делят Promise. */
  function resolveAvatar(name) {
    if (!avatar || !name) return Promise.resolve(null);
    const cached = readCache(name);
    if (cached !== undefined) return Promise.resolve(cached);
    const shared = coverJobs.get(name);
    if (shared) return shared;
    const job = Promise.resolve()
      .then(() => avatar({ name }))
      .then(url => {
        const u = url || null;
        remember(name, u);
        return u;
      })
      .catch(e => {
        console.warn('[ChipInput] avatar', name, e && e.message);
        remember(name, null);
        return null;
      })
      .finally(() => { if (coverJobs.get(name) === job) coverJobs.delete(name); });
    coverJobs.set(name, job);
    return job;
  }

  /* ---------- покраска слотов (адресно по имени) ---------- */
  function setArt(slot, url) {
    const cur = slot.querySelector('img');
    if (cur && cur.getAttribute('src') === url) { slot.classList.add('has-art'); return; }
    slot.innerHTML = `<img src="${url}" alt="" decoding="async">`;
    slot.classList.add('has-art');
  }

  function setPlaceholder(slot) {
    slot.classList.remove('has-art');
    slot.innerHTML = icon(avatarIcon);
  }

  /** Все живые слоты этого имени: пункты меню + выбранные чипы. */
  function slotsOf(name) {
    const key = cssEscape(name);
    const out = [];
    try {
      menu.querySelectorAll(`[data-dd-name="${key}"] .edc-opt-cover`).forEach(n => out.push(n));
      box.querySelectorAll(`[data-chip-name="${key}"]`).forEach(n => out.push(n));
    } catch (e) {
      console.warn('[ChipInput] селектор аватара', name, e && e.message);
    }
    return out;
  }

  function paintName(name, url) {
    if (!alive || !url) return;
    for (const slot of slotsOf(name)) {
      if (slot.isConnected) setArt(slot, url);
    }
  }

  /** Повтор для «арта пока нет», пока меню открыто ( bounded tries ). */
  function scheduleRetry() {
    if (retryPending || !alive) return;
    retryPending = true;
    timers.later(() => {
      retryPending = false;
      if (!alive || !dd.isOpen()) return;
      paintMenu(dd.items());
    }, AVATAR_RETRY_MS);
  }

  function needsRetry(name) {
    const hit = coverCache.get(name);
    return !!hit && !hit.url && hit.tries < AVATAR_MAX_TRIES;
  }

  /** Покраска видимого меню. Не зависит от индексов и перерисовок. */
  function paintMenu(items) {
    if (!avatar || !alive) return;
    let waiting = false;
    for (const it of (items || [])) {
      const name = it && it.name;
      if (!name) continue;
      const slots = slotsOf(name);
      if (!slots.length) continue;
      const cached = readCache(name);
      if (cached) { slots.forEach(s => setArt(s, cached)); continue; }
      if (cached === null) { if (needsRetry(name)) waiting = true; continue; }
      resolveAvatar(name).then(url => {
        if (!alive) return;
        if (url) paintName(name, url);
        else if (needsRetry(name) && dd.isOpen()) scheduleRetry();
      });
    }
    if (waiting && dd.isOpen()) scheduleRetry();
  }

  /** Докраска выбранных чипов (по имени, не по индексу). */
  function paintChips() {
    if (!avatar || !alive) return;
    for (const name of vals) {
      const cached = readCache(name);
      if (cached) { paintName(name, cached); continue; }
      if (cached === null) continue;
      resolveAvatar(name).then(url => { if (alive && url) paintName(name, url); });
    }
  }

  /* ---------- само-лечение битых blob-URL ----------
     error не всплывает — слушаем в capture-фазе на меню и боксе. */
  const onImgError = e => {
    if (!alive) return;
    const img = e.target;
    if (!img || img.tagName !== 'IMG') return;
    const holder = img.closest('[data-dd-name], [data-chip-name]');
    if (!holder) return;
    const name = holder.dataset.ddName || holder.dataset.chipName;
    if (!name) return;
    const slot = img.closest('.edc-opt-cover, .edc-chip-cover');
    if (slot) setPlaceholder(slot);
    const prev = coverCache.get(name);
    const tries = ((prev && prev.tries) || 0) + 1;
    if (tries > AVATAR_MAX_TRIES) {
      console.warn('[ChipInput] аватар не восстановился, оставляю плейсхолдер:', name);
      coverCache.set(name, { url: null, at: Date.now(), tries });
      return;
    }
    /* at:0 → негатив сразу протухший: перезапрос без ожидания TTL. */
    coverCache.set(name, { url: null, at: 0, tries });
    console.warn('[ChipInput] битый URL аватара, перезапрашиваю:', name);
    resolveAvatar(name).then(url => { if (alive && url) paintName(name, url); });
  };
  menu.addEventListener('error', onImgError, true);
  box.addEventListener('error', onImgError, true);

  /* ---------- чипы и ввод ---------- */
  function emit() { try { onChange([...vals]); } catch (e) { console.error('[ChipInput] onChange', e); } }

  function renderChips() {
    box.querySelectorAll('.edc-chip').forEach(n => n.remove());
    vals.forEach((v, i) => {
      const c = document.createElement('span');
      c.className = 'edc-chip';
      c.innerHTML = `
<button type="button" class="edc-chip-main" data-copy="${i}" title="${esc(t('editor.chipCopyHint', { name: v }))}">
<span class="edc-chip-cover" data-chip-cover="${i}" data-chip-name="${esc(v)}" aria-hidden="true">${icon(avatarIcon)}</span>
<span class="edc-chip-name">${esc(v)}</span>
<span class="edc-chip-done" aria-hidden="true">${icon('check')}</span>
</button>
<button type="button" class="edc-chip-rm" data-rm="${i}" aria-label="${esc(t('editor.chipRemove', { name: v }))}">${icon('close')}</button>`;
      box.insertBefore(c, input);
    });
    input.placeholder = vals.length ? '' : placeholder;
    paintChips();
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
    let ok = false;
    try { ok = await copyText(name); }
    catch (e) { console.warn('[ChipInput] копирование имени:', name, e && e.message); }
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
      timers.clear();
      coverJobs.clear();
      coverCache.clear();
      menu.removeEventListener('error', onImgError, true);
      box.removeEventListener('error', onImgError, true);
      dd.destroy();
    },
  };
}

// TODO: Future Enhancement — drag-to-reorder чипов (порядок = вклад авторов).
export default { chipInput };