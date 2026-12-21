/* ============================================================
ONYX · Экран эквалайзера (#/equalizer).
УНИФИКАЦИЯ: «Назад» → router.back('/library'). Остальное без изменений.
Тумблер, пресеты-чипы, полосы (число и частоты — от устройства
в native, 5 фиксированных в web), бас-буст, тумблер живого спектра.
«Интенсивность пульса» — сколько энергии контурный пульс
обложки берёт от баса (Спокойно / Обычно / Мощно). Работает и в
браузере, поэтому НЕ прячется вместе с native-строкой спектра.
Значение живёт в settings.pulseGain, читает его components/
coverPulse.js; дефолт 'normal' без миграции Store.
Все контролы — фабрики controls.js, все цвета — токены темы.
ИЗМЕНЕНО (партия U2):
· подписка получила СЕЛЕКТОР (enabled/preset/bands/bass/mode/info +
settings.spectrum/pulseGain). Прежде sync звался на ЛЮБОЕ изменение
settings — каждый тик громкости пересобирал чипы пресетов;
· renderPresets мемоизируется по preset: innerHTML чипов пишется
только при реальной смене пресета, а не на каждый sync.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import player from '../components/player.js';
import eq, { PRESET_KEYS, DB_MIN, DB_MAX } from '../services/equalizerService.js';
import { sectionCard, toggleRow, rangeRow, segmentedRow, hintText } from '../components/controls.js';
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
  const chips = document.createElement('div');
  chips.className = 'chips eq-presets';
  bandsCard.el.appendChild(chips);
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
    if (cur === lastPresetSig) return;
    lastPresetSig = cur;
    chips.innerHTML = PRESET_KEYS.map(k =>
      `<button class="chip${cur === k ? ' is-active' : ''}" data-preset="${k}">${esc(t('eq.preset.' + k))}</button>`
    ).join('') + (cur === 'custom' ? `<span class="chip is-active">${esc(t('eq.preset.custom'))}</span>` : '');
  }
  chips.addEventListener('click', e => {
    const b = e.target.closest('[data-preset]');
    if (b) eq.setPreset(b.dataset.preset);
  });
  function sync() {
    const s = store.get().equalizer;
    enable.set(s.enabled);
    bass.set(s.bass);
    if (eq.bandCount() !== builtCount) buildBands();
    bandRows.forEach((r, i) => r.set(((s.bands[i] || 0) - DB_MIN) / (DB_MAX - DB_MIN)));
    renderPresets();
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
  const un = store.subscribe(['equalizer', 'settings'], sync,
    s => [s.equalizer.enabled, s.equalizer.preset, s.equalizer.bands, s.equalizer.bass,
      s.equalizer.mode, s.equalizer.info, s.settings.spectrum, s.settings.pulseGain]);
  buildBands();
  sync();
  return () => { un(); };
}