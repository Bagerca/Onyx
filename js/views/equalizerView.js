// js/views/equalizerView.js
/* ============================================================
ONYX · Экран эквалайзера (#/equalizer).
УНИФИКАЦИЯ: «Назад» → router.back('/library'). 
Тумблер, пресеты-чипы, полосы (число и частоты — от устройства
в native, 5 фиксированных в web), бас-буст, тумблер живого спектра.
«Интенсивность пульса» — сколько энергии контурный пульс
обложки берёт от баса (Спокойно / Обычно / Мощно).
Все контролы — фабрики controls.js, все цвета — токены темы.
ИЗМЕНЕНО (Этап 2): Добавлено управление пользовательскими пресетами.
Кнопка "Сохранить" (активна при preset === 'custom') и кнопка
"Управление" (открывает sheetMenu с опциями сохранить/переименовать/удалить).
============================================================ */
import store from '../store.js';
import router from '../router.js';
import player from '../components/player.js';
import eq, { PRESET_KEYS, DB_MIN, DB_MAX } from '../services/equalizerService.js';
import { sectionCard, toggleRow, rangeRow, segmentedRow, hintText } from '../components/controls.js';
import { sheetMenu, openModal, toast, confirmDialog } from '../components/modal.js';
import { icon } from '../utils/icons.js';
import { $, esc } from '../utils/helpers.js';
import { t } from '../utils/strings.js';

const PULSE_KEYS = ['calm', 'normal', 'strong'];
const PULSE_ICON = { calm: 'moon', normal: 'wave', strong: 'sparkle' };

export function mount(outlet) {
  const view = document.createElement('section');
  view.className = 'view';
  view.innerHTML = `
<header class="view-head">
  <button class="icon-btn" data-back aria-label="${esc(t('editor.back'))}">${icon('back')}</button>
  <div class="grow"><h1 class="view-title">${esc(t('eq.title'))}</h1></div>
  <span class="engine-pill" data-mode>${icon('wave')}<span></span></span>
</header>
<div class="view-scroll" data-cards></div>`;
  outlet.appendChild(view);

  const cards = $('[data-cards]', view);
  const modePill = $('[data-mode]', view);

  /* --- Карточка: включение + спектр + интенсивность пульса --- */
  const mainCard = sectionCard(t('eq.enable'));
  const enable = toggleRow({
    name: t('eq.enable'), desc: t('eq.enableDesc'),
    value: store.get().equalizer.enabled,
    onChange: v => eq.setEnabled(v)
  });
  const spectrum = toggleRow({
    name: t('eq.spectrum'), desc: t('eq.spectrumDesc'),
    value: store.get().settings.spectrum !== false,
    onChange: v => player.setSpectrum(v)
  });
  const spectrumHint = hintText(t('eq.spectrumHint'));
  const pulse = segmentedRow({
    name: t('eq.pulse'),
    desc: t('eq.pulseDesc'),
    options: PULSE_KEYS.map(k => ({ value: k, label: t('eq.pulse.' + k), icon: PULSE_ICON[k] })),
    value: PULSE_KEYS.includes(store.get().settings.pulseGain) ? store.get().settings.pulseGain : 'normal',
    onChange: v => {
      store.setSettings({ pulseGain: v });
      console.log('[EQ] интенсивность пульса:', v);
    }
  });
  mainCard.add(enable, spectrum, spectrumHint, pulse);
  cards.appendChild(mainCard.el);

  /* --- Карточка: пресеты + полосы + бас --- */
  const bandsCard = sectionCard(t('eq.bands'));
  
  const chipsRow = document.createElement('div');
  chipsRow.style.cssText = 'display:flex; gap:var(--space-2); align-items:center; flex-wrap:wrap; margin-bottom:var(--space-3);';
  
  const chips = document.createElement('div');
  chips.className = 'chips eq-presets';
  chips.style.cssText = 'flex:1; min-width:0;';
  chipsRow.appendChild(chips);

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'icon-btn';
  saveBtn.dataset.savePreset = '';
  saveBtn.setAttribute('aria-label', t('eq.savePreset'));
  saveBtn.title = t('eq.savePreset');
  saveBtn.innerHTML = icon('plus');
  chipsRow.appendChild(saveBtn);

  const manageBtn = document.createElement('button');
  manageBtn.type = 'button';
  manageBtn.className = 'icon-btn';
  manageBtn.dataset.managePresets = '';
  manageBtn.setAttribute('aria-label', t('eq.managePresets'));
  manageBtn.title = t('eq.managePresets');
  manageBtn.innerHTML = icon('more');
  chipsRow.appendChild(manageBtn);

  bandsCard.el.appendChild(chipsRow);

  const bandsBox = document.createElement('div');
  bandsBox.className = 'eq-bands';
  bandsCard.el.appendChild(bandsBox);

  const bass = rangeRow({
    name: t('eq.bass'), desc: t('eq.bassDesc'),
    value: store.get().equalizer.bass,
    onChange: v => eq.setBass(v)
  });
  bandsCard.add(bass, hintText(t('eq.hint')));
  cards.appendChild(bandsCard.el);

  let bandRows = [], builtCount = -1;
  let lastPresetSig = null;
  let lastCustomsSig = '';

  function freqLabel(i) {
    const hz = eq.bandHz(i);
    return hz >= 1000 
      ? t('eq.khz', { v: (hz / 1000).toFixed(1).replace(/\.0$/, '') })
      : t('eq.hz', { v: Math.round(hz) });
  }

  function buildBands() {
    const n = eq.bandCount();
    builtCount = n;
    bandsBox.innerHTML = '';
    bandRows = [];
    const bands = store.get().equalizer.bands;
    for (let i = 0; i < n; i++) {
      const db = bands[i] || 0;
      const row = rangeRow({
        name: freqLabel(i),
        value: (db - DB_MIN) / (DB_MAX - DB_MIN),
        onChange: v => eq.setBand(i, Math.round((DB_MIN + v * (DB_MAX - DB_MIN)) * 2) / 2),
        format: v => {
          const d = DB_MIN + v * (DB_MAX - DB_MIN);
          return (d > 0 ? '+' : '') + d.toFixed(1) + ' dB';
        }
      });
      bandRows.push(row);
      row.nodes.forEach(nd => bandsBox.appendChild(nd));
    }
  }

  function renderPresets() {
    const cur = store.get().equalizer.preset;
    const customs = eq.getCustomPresets();
    const customsSig = customs.map(p => p.name).join('|');
    if (cur === lastPresetSig && customsSig === lastCustomsSig) return;
    lastPresetSig = cur;
    lastCustomsSig = customsSig;

    const showCustomChip = cur === 'custom' && !customs.some(p => p.name === cur);
    
    chips.innerHTML = PRESET_KEYS.map(k => 
      `<button class="chip${cur === k ? ' is-active' : ''}" data-preset="${esc(k)}">${esc(t('eq.preset.' + k))}</button>`
    ).join('') + 
    (showCustomChip ? `<span class="chip is-active">${esc(t('eq.preset.custom'))}</span>` : '') +
    customs.map(p => 
      `<button class="chip${cur === p.name ? ' is-active' : ''}" data-preset="${esc(p.name)}">${esc(p.name)}</button>`
    ).join('');
  }

  chips.addEventListener('click', e => {
    const b = e.target.closest('[data-preset]');
    if (b) eq.setPreset(b.dataset.preset);
  });

  function openSaveModal() {
    const body = document.createElement('div');
    body.innerHTML = `<input class="input" data-name placeholder="${esc(t('eq.savePresetPh'))}" maxlength="32" autocomplete="off">`;
    openModal({
      title: t('eq.savePreset'),
      body,
      actions: [
        { label: t('common.cancel'), kind: 'ghost', onClick: close => close() },
        { 
          label: t('common.save'), kind: 'primary', onClick: close => {
            const name = body.querySelector('[data-name]').value.trim();
            if (!name) { toast(t('eq.presetNeedName'), 'warning'); return; }
            if (PRESET_KEYS.includes(name) || name === 'custom') { toast(t('eq.presetReserved'), 'warning'); return; }
            const existing = eq.getCustomPresets().find(p => p.name === name);
            if (existing) {
              // Перезаписываем без подтверждения
            }
            const ok = eq.saveCustomPreset(name);
            if (ok) {
              toast(t('eq.presetSaved', { name }), 'success');
              close();
            }
          }
        }
      ]
    });
    setTimeout(() => body.querySelector('[data-name]')?.focus(), 100);
  }

  function openManageMenu() {
    const customs = eq.getCustomPresets();
    const items = [];
    
    items.push({
      icon: 'plus',
      label: t('eq.savePreset'),
      disabled: store.get().equalizer.preset !== 'custom',
      onClick: openSaveModal
    });
    
    if (customs.length) {
      for (const p of customs) {
        items.push({
          icon: 'wave',
          label: p.name,
          onClick: () => eq.setPreset(p.name)
        });
      }
      items.push({
        icon: 'edit',
        label: t('eq.renamePreset'),
        onClick: openRenameMenu
      });
      items.push({
        icon: 'trash',
        label: t('eq.deletePreset'),
        danger: true,
        onClick: openDeleteMenu
      });
    }
    
    sheetMenu({ title: t('eq.managePresets'), items });
  }

  function openRenameMenu() {
    const customs = eq.getCustomPresets();
    if (!customs.length) return;
    const items = customs.map(p => ({
      icon: 'edit',
      label: p.name,
      onClick: () => openRenameModal(p.name)
    }));
    sheetMenu({ title: t('eq.renamePreset'), items });
  }

  function openRenameModal(oldName) {
    const body = document.createElement('div');
    body.innerHTML = `<input class="input" data-name maxlength="32" value="${esc(oldName)}" autocomplete="off">`;
    openModal({
      title: t('eq.renamePreset'),
      body,
      actions: [
        { label: t('common.cancel'), kind: 'ghost', onClick: close => close() },
        { 
          label: t('common.save'), kind: 'primary', onClick: close => {
            const newName = body.querySelector('[data-name]').value.trim();
            if (!newName) { toast(t('eq.presetNeedName'), 'warning'); return; }
            if (PRESET_KEYS.includes(newName) || newName === 'custom') { toast(t('eq.presetReserved'), 'warning'); return; }
            if (newName !== oldName && eq.getCustomPresets().some(p => p.name === newName)) {
              toast(t('eq.presetExists'), 'warning'); return;
            }
            const ok = eq.renameCustomPreset(oldName, newName);
            if (ok) {
              toast(t('eq.presetRenamed'), 'success');
              close();
            }
          }
        }
      ]
    });
    setTimeout(() => {
      const input = body.querySelector('[data-name]');
      input?.focus();
      input?.select();
    }, 100);
  }

  function openDeleteMenu() {
    const customs = eq.getCustomPresets();
    if (!customs.length) return;
    const items = customs.map(p => ({
      icon: 'trash',
      label: p.name,
      danger: true,
      onClick: async () => {
        const ok = await confirmDialog({
          title: t('eq.deletePreset'),
          text: t('eq.deletePresetConfirm', { name: p.name }),
          confirmLabel: t('common.delete'),
          danger: true
        });
        if (!ok) return;
        if (eq.deleteCustomPreset(p.name)) {
          toast(t('eq.presetDeleted', { name: p.name }), 'success');
        }
      }
    }));
    sheetMenu({ title: t('eq.deletePreset'), items });
  }

  function sync() {
    const s = store.get().equalizer;
    enable.set(s.enabled);
    bass.set(s.bass);
    
    if (eq.bandCount() !== builtCount) buildBands();
    bandRows.forEach((r, i) => r.set(((s.bands[i] || 0) - DB_MIN) / (DB_MAX - DB_MIN)));
    
    renderPresets();
    
    saveBtn.disabled = s.preset !== 'custom';
    
    const pg = store.get().settings.pulseGain;
    pulse.set(PULSE_KEYS.includes(pg) ? pg : 'normal');
    
    const native = s.mode === 'native';
    spectrum.nodes.concat(spectrumHint.nodes).forEach(nd => nd.classList.toggle('hidden', !native));
    
    modePill.classList.toggle('ok', native && !!(s.info && s.info.available));
    modePill.classList.toggle('warn', s.mode === 'off');
    modePill.querySelector('span').textContent = native 
      ? t('eq.mode.native', { n: eq.bandCount() }) 
      : (s.mode === 'web' ? t('eq.mode.web') : t('eq.mode.off'));
  }

  $('[data-back]', view).addEventListener('click', () => router.back('/library'));
  saveBtn.addEventListener('click', openSaveModal);
  manageBtn.addEventListener('click', openManageMenu);
  
  const un = store.subscribe(['equalizer', 'settings'], sync,
    s => [s.equalizer.enabled, s.equalizer.preset, s.equalizer.bands, s.equalizer.bass, s.equalizer.preamp,
          s.equalizer.mode, s.equalizer.info, s.settings.spectrum, s.settings.pulseGain]);
  
  buildBands();
  sync();
  return () => { 
    un(); 
  };
}

export default { mount };