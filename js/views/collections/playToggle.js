// js/views/collections/playToggle.js
/* ============================================================
ONYX · Кнопка «Слушать / Пауза» на герое коллекции.
Раньше жила двумя копиями (artistView.updatePlayButton и
detailView.updatePlayButton) с одинаковым мемо-состоянием.
Теперь один владелец правила:
· активна = играющий трек входит в ids ЭТОЙ коллекции;
· состояние 'pause' только когда активна И играет;
· DOM пишется только при смене состояния (не на каждый тик);
· класс .is-playing и подпись — как в исходных экранах.

Клик остаётся за экраном: модуль владеет только визуалом.
Контракт: createPlayToggle({btn, getIds}) → { sync(), destroy() }.
============================================================ */
import store from '../../store.js';
import { icon } from '../../utils/icons.js';
import { esc } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';

export function createPlayToggle({ btn, getIds } = {}) {
  if (!btn || typeof getIds !== 'function') {
    console.warn('[PlayToggle] btn или getIds не заданы — кнопка не смонтирована');
    return { sync() {}, destroy() {} };
  }

  let last = '';

  function sync() {
    const p = store.get().player;
    const ids = getIds() || [];
    const active = !!p.currentId && ids.includes(p.currentId);
    const st = active && p.playing ? 'pause' : 'play';
    if (st === last) return;
    last = st;
    btn.innerHTML = icon(st === 'pause' ? 'pause' : 'play')
      + `<span>${esc(st === 'pause' ? t('common.pause') : t('collections.play'))}</span>`;
    btn.classList.toggle('is-playing', st === 'pause');
  }

  return {
    sync,
    destroy() { last = ''; },
  };
}

export default { createPlayToggle };