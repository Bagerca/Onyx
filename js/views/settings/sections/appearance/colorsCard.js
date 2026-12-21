// js/views/settings/sections/appearance/colorsCard.js
/* ============================================================
ONYX · Карточка «Цвета треков» (массовый подбор для адаптивной темы).
Выделено из settings/sections/appearanceSection.js: секция держала
две несвязанные ответственности — оформление интерфейса и пакетную
операцию над данными библиотеки.
Правила прежние, ДОСЛОВНО:
· счётчик окрашенных (всего/авто/ручные) обновляется по событию
  'onyx:trackcolor' и по смене состава библиотеки, оба через
  debounce — bulk шлёт событие на каждый трек, DOM не дёргается;
· прогресс ЛОКАЛЬНЫЙ (.scan-banner + progressBar width):
  Store.library.scan НЕ трогаем, иначе scanline соврал бы
  «Сканирование»;
· отмена между треками; уход с экрана отменяет цикл (destroy);
· ручные цвета сохраняются, треки без обложки честно считаются
  пропущенными — итог показывает все три числа;
· ленивая инициализация сервиса: он сам ждёт доступ к папке.
Карточка видна всегда: цвета — данные, тема лишь потребляет их.
Контракт секции-части: { el, destroy }.
============================================================ */
import store from '../../../../store.js';
import { sectionCard, infoRow, actionsRow, hintText } from '../../../../components/controls.js';
import { createProgressBar } from '../../../../components/progressBar.js';
import trackColorService from '../../../../services/trackColorService.js';
import { t, fmtNum } from '../../../../utils/strings.js';
import { toast, confirmDialog } from '../../../../components/modal.js';
import { debounce, esc } from '../../../../utils/helpers.js';

export function createColorsCard() {
  let alive = true;
  let busy = false, cancelled = false;

  const card = sectionCard(t('settings.trackColors'), 'eyedropper');

  const stat = infoRow({
    name: t('settings.trackColorsStat'),
    desc: t('settings.trackColorsDesc'),
    value: '…',
  });

  const runActions = actionsRow([
    { icon: 'sparkle', label: t('settings.trackColorsRun'), kind: 'primary', onClick: runBulk },
  ]);
  const runBtn = runActions.nodes[0].querySelector('button');

  /* Локальный баннер прогресса: классы .scan-banner/.scan-bar из
     shell.css, полоса в режиме width (их CSS-transition на width). */
  const banner = document.createElement('div');
  banner.className = 'scan-banner hidden';
  banner.innerHTML = `
<div class="scan-banner-top">
<span class="loader-squares"><i></i><i></i><i></i></span>
<span>${esc(t('settings.trackColorsProgress'))}</span>
<span class="num" data-colors-num>0/0</span>
</div>
<div class="scan-bar"><i data-colors-bar></i></div>
<div class="set-actions">
<button type="button" class="btn btn-s btn-ghost" data-colors-cancel>${esc(t('common.cancel'))}</button>
</div>`;

  const numEl = banner.querySelector('[data-colors-num]');
  const cancelBtn = banner.querySelector('[data-colors-cancel]');
  const bar = createProgressBar(banner.querySelector('[data-colors-bar]'), { mode: 'width' });

  card.add(stat, runActions, banner, hintText(t('settings.trackColorsHint')));

  /* ---------- счётчик ---------- */
  function refreshCount() {
    if (!alive) return;
    try {
      const st = trackColorService.stats();
      const total = store.get().library.tracks.length;
      stat.set(`${fmtNum(st.total)} / ${fmtNum(total)}`);
      stat.setDesc(t('settings.trackColorsStatDesc', { auto: fmtNum(st.auto), manual: fmtNum(st.manual) }));
    } catch (e) {
      console.warn('[Settings] счётчик цветов:', e && e.message);
    }
  }
  const refreshCountDebounced = debounce(refreshCount, 250);

  /* ---------- массовый подбор ---------- */
  async function runBulk() {
    if (busy || !alive) return;
    const total = store.get().library.tracks.length;
    if (!total) { toast(t('settings.trackColorsEmpty'), 'info'); return; }

    const ok = await confirmDialog({
      title: t('settings.trackColorsConfirmTitle'),
      text: t('settings.trackColorsConfirm', { n: fmtNum(total) }),
      confirmLabel: t('settings.trackColorsRun'),
    });
    if (!ok || !alive) return;

    busy = true; cancelled = false;
    if (runBtn) runBtn.disabled = true;
    cancelBtn.disabled = false;
    banner.classList.remove('hidden');
    numEl.textContent = '0/' + total;
    bar.reset();
    console.log('[Settings] массовый подбор цветов:', total, 'треков');

    let res = null;
    try {
      res = await trackColorService.bulkAuto({
        onProgress: p => {
          if (!alive) return;
          numEl.textContent = p.done + '/' + p.total;
          bar.set(p.total ? p.done / p.total : 0);
        },
        isCancelled: () => cancelled || !alive,
      });
    } catch (e) {
      console.error('[Settings] подбор цветов упал', e);
      toast(t('settings.trackColorsFail'), 'error');
    }

    busy = false;
    if (!alive) return;   // экран ушёл — DOM не трогаем, персист уже сделан в сервисе

    banner.classList.add('hidden');
    bar.reset();
    if (runBtn) runBtn.disabled = false;
    refreshCount();

    if (!res) return;
    if (res.reason === 'busy') { toast(t('settings.trackColorsFail'), 'warning'); return; }
    if (res.cancelled) {
      toast(t('settings.trackColorsCancelled', { n: res.colored }), 'info');
      return;
    }

    let msg = t('settings.trackColorsDone', { n: res.colored });
    if (res.skipped) msg += ' · ' + t('settings.trackColorsSkipped', { n: res.skipped });
    if (res.kept) msg += ' · ' + t('settings.trackColorsKept', { n: res.kept });
    toast(msg, res.colored ? 'success' : 'info');
  }

  const onCancel = () => {
    if (!busy) return;
    cancelled = true;
    cancelBtn.disabled = true;
    console.log('[Settings] отмена подбора цветов по запросу');
  };
  cancelBtn.addEventListener('click', onCancel);

  /* ---------- подписки ---------- */
  const unLibrary = store.subscribe(['library'], refreshCountDebounced, st => [st.library.tracks]);
  const onColorEvent = () => refreshCountDebounced();
  window.addEventListener('onyx:trackcolor', onColorEvent);

  refreshCount();

  /* Ленивая инициализация сервиса: сервис сам ждёт доступ к папке. */
  trackColorService.init()
    .then(() => { if (alive) refreshCount(); })
    .catch(e => console.warn('[Settings] trackColor init:', e && e.message));

  return {
    el: card.el,
    destroy() {
      alive = false;
      cancelled = true;   // цикл остановится между треками (каждый трек атомарен)
      unLibrary();
      window.removeEventListener('onyx:trackcolor', onColorEvent);
      cancelBtn.removeEventListener('click', onCancel);
      bar.destroy();
    },
  };
}

// TODO: Future Enhancement — палитра недавних цветов и экспорт JSON через Share.
export default { createColorsCard };