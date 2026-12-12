/* ============================================================
ONYX · Секция «Воспроизведение»: громкость (живая двусторонняя
синхронизация с плеером), постоянная громкость + целевой уровень,
resume, очередь. Применение gain делает сам плеер — секция
только пишет настройки в Store.
============================================================ */
import store from '../../../store.js';
import player from '../../../components/player.js';
import { sectionCard, rangeRow, toggleRow, segmentedRow, hintText } from '../../../components/controls.js';
import { TARGET_KEYS } from '../../../services/normalizationService.js';
import { t } from '../../../utils/strings.js';

export function create() {
  const s = () => store.get().settings;
  const p = () => store.get().player;
  const card = sectionCard(t('settings.playback'));

  const volume = rangeRow({
    name: t('settings.volume'),
    value: p().muted ? 0 : p().volume,
    onChange: v => player.setVolume(v)
  });
  const normalize = toggleRow({
    name: t('settings.normalize'),
    desc: t('settings.normalizeDesc'),
    value: s().normalize,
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
    name: t('settings.resume'),
    desc: t('settings.resumeDesc'),
    value: s().resume,
    onChange: v => store.setSettings({ resume: v })
  });
  const keepQueue = toggleRow({
    name: t('settings.keepQueue'),
    desc: t('settings.keepQueueDesc'),
    value: s().keepQueue,
    onChange: v => store.setSettings({ keepQueue: v })
  });
  card.add(volume, normalize, target, hint, resume, keepQueue);

  function sync() {
    const st = s();
    normalize.set(st.normalize);
    target.set(st.normalizeTarget);
    // Целевой уровень и подсказка видны только при включённой нормализации
    [...target.nodes, ...hint.nodes].forEach(n => n.classList.toggle('hidden', !st.normalize));
    volume.set(p().muted ? 0 : p().volume);
  }
  sync();
  const un = store.subscribe(['settings', 'player'], sync);
  return { el: card.el, destroy: un };
}