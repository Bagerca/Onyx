// js/views/settings/sections/playbackSection.js
/* ============================================================
ONYX · Секция «Воспроизведение» + «Производительность».
ОПТИМИЗАЦИЯ: подписки с селекторами — секция больше не делает
~15 DOM-записей на каждый тик позиции. Управление тиром устройства
и отладочный оверлей (fps / long tasks / DOM / notify-в-сек).
ИЗМЕНЕНО (рефакторинг вида): иконки шапок карточек.
ИЗМЕНЕНО (партия U2): удалена избыточная подписка un2 — un1 уже
содержит player.volume/muted в селекторе и sync() красит громкость;
un2 делала ту же запись второй раз на каждый тик. Поведение 1:1.
============================================================ */
import store from '../../../store.js';
import player from '../../../components/player.js';
import perf from '../../../utils/perf.js';
import { sectionCard, rangeRow, toggleRow, segmentedRow, hintText, infoRow, actionsRow } from '../../../components/controls.js';
import { TARGET_KEYS } from '../../../services/normalizationService.js';
import { t } from '../../../utils/strings.js';

const MODE_LABEL = { auto: 'Авто', eco: 'Экономный', max: 'Максимум' };

export function create() {
  const s = () => store.get().settings;
  const p = () => store.get().player;
  const card = sectionCard(t('settings.playback'), 'play');
  const volume = rangeRow({ name: t('settings.volume'), value: p().muted ? 0 : p().volume, onChange: v => player.setVolume(v) });
  const normalize = toggleRow({
    name: t('settings.normalize'), desc: t('settings.normalizeDesc'), value: s().normalize,
    onChange: v => store.setSettings({ normalize: v })
  });
  const target = segmentedRow({
    name: t('settings.normalizeTarget'),
    options: TARGET_KEYS.map(k => ({ value: k, label: t('settings.normalize.' + k) })),
    value: s().normalizeTarget,
    onChange: v => store.setSettings({ normalizeTarget: v })
  });
  const hint = hintText(t('settings.normalizeHint'));
  const resume = toggleRow({
    name: t('settings.resume'), desc: t('settings.resumeDesc'), value: s().resume,
    onChange: v => store.setSettings({ resume: v })
  });
  const keepQueue = toggleRow({
    name: t('settings.keepQueue'), desc: t('settings.keepQueueDesc'), value: s().keepQueue,
    onChange: v => store.setSettings({ keepQueue: v })
  });
  card.add(volume, normalize, target, hint, resume, keepQueue);

  /* --- Производительность --- */
  const perfCard = sectionCard('Производительность', 'wave');
  const perfMode = segmentedRow({
    name: 'Режим',
    desc: 'Экономный отключает фоновые анимации и снижает частоту спектра',
    options: ['auto', 'eco', 'max'].map(m => ({ value: m, label: MODE_LABEL[m] })),
    value: perf.getMode(),
    onChange: v => { perf.setMode(v); syncPerf(); }
  });
  const tierRow = infoRow({ name: 'Устройство', desc: 'Определено по ядрам, памяти и DPI', value: '…' });
  const fpsRow = infoRow({ name: 'Кадров в секунду', desc: 'Обновляется раз в секунду', value: '…' });
  const loadRow = infoRow({ name: 'Нагрузка', desc: 'DOM-узлы · длинные задачи · обновлений/с', value: '…' });
  const perfActions = actionsRow([
    { icon: 'wave', label: 'Показать счётчики', onClick: () => { const on = perf.toggleOverlay(); syncPerf(); console.log('[Perf] оверлей:', on); } }
  ]);
  perfCard.add(perfMode, tierRow, fpsRow, loadRow, perfActions, hintText('Если список дёргается — включите «Экономный». Счётчики показывают реальную частоту кадров на экране.'));

  let lastNorm = null;
  function sync() {
    const st = s();
    normalize.set(st.normalize);
    target.set(st.normalizeTarget);
    if (st.normalize !== lastNorm) {
      lastNorm = st.normalize;
      [...target.nodes, ...hint.nodes].forEach(n => n.classList.toggle('hidden', !st.normalize));
    }
    volume.set(p().muted ? 0 : p().volume);
  }
  function syncPerf() {
    perfMode.set(perf.getMode());
    tierRow.set(`${perf.getTier()} (авто: ${perf.detectedTier()})`);
    const st = perf.stats();
    fpsRow.set(String(st.fps));
    fpsRow.valueEl.classList.toggle('health-pill', st.fps > 0 && st.fps < 45);
    loadRow.set(`${st.nodes} · ${st.longTasks} · ${st.notifyRate}`);
  }
  sync(); syncPerf();
  const un1 = store.subscribe(['settings', 'player'], sync,
    st => [st.settings.normalize, st.settings.normalizeTarget, st.player.volume, st.player.muted]);
  const unPerf = perf.onStats(() => syncPerf());
  const onPerfChange = () => syncPerf();
  window.addEventListener('onyx:perf', onPerfChange);
  return {
    el: (() => { const wrap = document.createDocumentFragment(); wrap.appendChild(card.el); wrap.appendChild(perfCard.el); return wrap; })(),
    destroy() { un1(); unPerf(); window.removeEventListener('onyx:perf', onPerfChange); }
  };
}