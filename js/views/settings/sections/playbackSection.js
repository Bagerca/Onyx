// js/views/settings/sections/playbackSection.js
/* ============================================================
ONYX · Секция «Воспроизведение» + «Анализ громкости» +
«Производительность».
ОПТИМИЗАЦИЯ: подписки с селекторами — тики позиции не дёргают DOM.

ИЗМЕНЕНО (уровни B+C):
· ридаут «Выравнивание сейчас» показывает gain в dB (со знаком:
  минус — приглушение, плюс — подъём), измеренный LUFS, цель и
  пик; если подъём упёрся в пики — честная пометка;
· НОВАЯ карточка «Анализ громкости»: покрытие (обработано N из M),
  кнопка массового анализа с подтверждением, ЛОКАЛЬНЫЙ баннер
  прогресса и отмена. Store.library.scan НЕ трогаем — scanline не
  должен врать «Сканирование»;
· подсказка объясняет новую политику: тихие поднимаются до
  предела по пикам, анализ читает файл целиком и стоит батареи.
Уход с экрана отменяет цикл между треками.
============================================================ */
import store from '../../../store.js';
import player from '../../../components/player.js';
import perf from '../../../utils/perf.js';
import normalization from '../../../services/normalizationService.js';
import { sectionCard, rangeRow, toggleRow, segmentedRow, hintText, infoRow, actionsRow } from '../../../components/controls.js';
import { createProgressBar } from '../../../components/progressBar.js';
import { TARGET_KEYS } from '../../../services/normalizationService.js';
import { t, fmtNum } from '../../../utils/strings.js';
import { toast, confirmDialog } from '../../../components/modal.js';
import { debounce, esc } from '../../../utils/helpers.js';

const MODE_LABEL = { auto: 'Авто', eco: 'Экономный', max: 'Максимум' };

export function create() {
  let alive = true;
  const s = () => store.get().settings;
  const p = () => store.get().player;

  /* ---------- Воспроизведение ---------- */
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
  const normNow = infoRow({ name: t('settings.normalizeNow'), desc: t('settings.normalizeNowDesc'), value: '…' });
  const resume = toggleRow({
    name: t('settings.resume'), desc: t('settings.resumeDesc'), value: s().resume,
    onChange: v => store.setSettings({ resume: v })
  });
  const keepQueue = toggleRow({
    name: t('settings.keepQueue'), desc: t('settings.keepQueueDesc'), value: s().keepQueue,
    onChange: v => store.setSettings({ keepQueue: v })
  });
  card.add(volume, normalize, target, hint, normNow, resume, keepQueue);

  /* ---------- Анализ громкости ---------- */
  const loudCard = sectionCard(t('settings.loudness'), 'wave');
  const coverage = infoRow({ name: t('settings.loudnessCoverage'), desc: t('settings.loudnessCoverageDesc'), value: '…' });
  const runActions = actionsRow([
    { icon: 'sparkle', label: t('settings.loudnessRun'), kind: 'primary', onClick: runBulk },
  ]);
  const runBtn = runActions.nodes[0].querySelector('button');

  const banner = document.createElement('div');
  banner.className = 'scan-banner hidden';
  banner.innerHTML = `
<div class="scan-banner-top">
<span class="loader-squares"><i></i><i></i><i></i></span>
<span>${esc(t('settings.loudnessProgress'))}</span>
<span class="num" data-loud-num>0/0</span>
</div>
<div class="scan-bar"><i data-loud-bar></i></div>
<div class="set-actions">
<button type="button" class="btn btn-s btn-ghost" data-loud-cancel>${esc(t('common.cancel'))}</button>
</div>`;
  const numEl = banner.querySelector('[data-loud-num]');
  const cancelBtn = banner.querySelector('[data-loud-cancel]');
  const bar = createProgressBar(banner.querySelector('[data-loud-bar]'), { mode: 'width' });
  loudCard.add(coverage, runActions, banner, hintText(t('settings.loudnessHint')));

  /* ---------- Производительность ---------- */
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

  /* ---------- ридаут выравнивания ---------- */
  let lastNorm = null;

  function paintNormNow() {
    if (!alive || !s().normalize) return;
    const id = p().currentId;
    if (!id) {
      normNow.set(t('settings.normalizeNoTrack'));
      normNow.setDesc(t('settings.normalizeNowDesc'));
      normNow.valueEl.classList.remove('health-pill');
      return;
    }
    const d = normalization.describe(id, s().normalizeTarget);
    if (!d.known) {
      normNow.set(d.pending ? t('settings.normalizeMeasuring') : t('settings.normalizeUnknown'));
      normNow.setDesc(t('settings.normalizePending'));
      normNow.valueEl.classList.add('health-pill');
      return;
    }
    const db = 20 * Math.log10(d.gain);
    normNow.set(Math.abs(db) < 0.05
      ? t('settings.normalizeFlat')
      : (db > 0 ? '+' : '−') + Math.abs(db).toFixed(1) + ' dB');
    let desc = t('settings.normalizeDetail', {
      level: d.lufs.toFixed(1),
      target: String(d.target),
      peak: d.peakDb != null ? d.peakDb.toFixed(1) : '—',
    });
    if (d.limited) desc += ' · ' + t('settings.normalizeLimited');
    normNow.setDesc(desc);
    normNow.valueEl.classList.remove('health-pill');
  }

  async function refreshCoverage() {
    if (!alive) return;
    try {
      const total = store.get().library.tracks.length;
      const n = await normalization.analyzedCount();
      if (!alive) return;
      coverage.set(`${fmtNum(n)} / ${fmtNum(total)}`);
    } catch (e) {
      console.warn('[Settings] покрытие громкости:', e && e.message);
    }
  }
  const coverageDebounced = debounce(refreshCoverage, 400);

  /* ---------- массовый анализ ---------- */
  let busy = false, cancelled = false;

  async function runBulk() {
    if (busy || !alive) return;
    const total = store.get().library.tracks.length;
    if (!total) { toast(t('settings.loudnessEmpty'), 'info'); return; }
    const ok = await confirmDialog({
      title: t('settings.loudnessConfirmTitle'),
      text: t('settings.loudnessConfirm', { n: fmtNum(total) }),
      confirmLabel: t('settings.loudnessRun'),
    });
    if (!ok || !alive) return;

    busy = true; cancelled = false;
    if (runBtn) runBtn.disabled = true;
    cancelBtn.disabled = false;
    banner.classList.remove('hidden');
    numEl.textContent = '0/' + total;
    bar.reset();
    console.log('[Settings] массовый анализ громкости:', total, 'треков');

    let res = null;
    try {
      res = await normalization.bulkAnalyze({
        onProgress: pr => {
          if (!alive) return;
          numEl.textContent = pr.done + '/' + pr.total;
          bar.set(pr.total ? pr.done / pr.total : 0);
        },
        isCancelled: () => cancelled || !alive,
      });
    } catch (e) {
      console.error('[Settings] анализ громкости упал', e);
      toast(t('settings.loudnessFail'), 'error');
    }

    busy = false;
    if (!alive) return;
    banner.classList.add('hidden');
    bar.reset();
    if (runBtn) runBtn.disabled = false;
    refreshCoverage();
    paintNormNow();

    if (!res) return;
    if (res.reason === 'busy') { toast(t('settings.loudnessFail'), 'warning'); return; }
    if (res.cancelled) {
      toast(t('settings.loudnessCancelled', { n: res.measured }), 'info');
      return;
    }
    let msg = t('settings.loudnessDone', { n: res.measured });
    if (res.fresh) msg += ' · ' + t('settings.loudnessFresh', { n: res.fresh });
    if (res.failed) msg += ' · ' + t('settings.loudnessFailed', { n: res.failed });
    toast(msg, res.measured ? 'success' : 'info');
  }

  const onCancel = () => {
    if (!busy) return;
    cancelled = true;
    cancelBtn.disabled = true;
    console.log('[Settings] отмена анализа громкости по запросу');
  };
  cancelBtn.addEventListener('click', onCancel);

  /* ---------- синхронизация ---------- */
  function sync() {
    const st = s();
    normalize.set(st.normalize);
    target.set(st.normalizeTarget);
    if (st.normalize !== lastNorm) {
      lastNorm = st.normalize;
      [...target.nodes, ...hint.nodes, ...normNow.nodes].forEach(n => n.classList.toggle('hidden', !st.normalize));
    }
    volume.set(p().muted ? 0 : p().volume);
    paintNormNow();
  }

  function syncPerf() {
    perfMode.set(perf.getMode());
    tierRow.set(`${perf.getTier()} (авто: ${perf.detectedTier()})`);
    const st = perf.stats();
    fpsRow.set(String(st.fps));
    fpsRow.valueEl.classList.toggle('health-pill', st.fps > 0 && st.fps < 45);
    loadRow.set(`${st.nodes} · ${st.longTasks} · ${st.notifyRate}`);
  }

  sync(); syncPerf(); refreshCoverage();

  const un1 = store.subscribe(['settings', 'player'], sync,
    st => [st.settings.normalize, st.settings.normalizeTarget,
      st.player.currentId, st.player.volume, st.player.muted]);
  const unLib = store.subscribe(['library'], coverageDebounced, st => [st.library.tracks]);
  const unGain = normalization.onGain(id => {
    if (id === p().currentId) paintNormNow();
    coverageDebounced();
  });
  const unPerf = perf.onStats(() => syncPerf());
  const onPerfChange = () => syncPerf();
  window.addEventListener('onyx:perf', onPerfChange);

  return {
    el: (() => {
      const wrap = document.createDocumentFragment();
      wrap.appendChild(card.el);
      wrap.appendChild(loudCard.el);
      wrap.appendChild(perfCard.el);
      return wrap;
    })(),
    destroy() {
      alive = false;
      cancelled = true;      // цикл остановится между треками
      un1(); unLib(); unGain(); unPerf();
      window.removeEventListener('onyx:perf', onPerfChange);
      cancelBtn.removeEventListener('click', onCancel);
      bar.destroy();
    }
  };
}