// js/views/health/dashboard.js
/* ============================================================
ONYX · Дашборд полноты метаданных + чипы-фильтры.
Выделено из healthView.renderDash/counts/createDashBar.
Правила прежние, ДОСЛОВНО:
· counts() — один проход по библиотеке (ok/bad/per-field);
· кольцо, три числа и полоса красятся ТОЛЬКО при смене сигнатуры
  чисел (батч тегов не дёргает DOM по кругу);
· чипы фильтров — при смене сигнатуры чисел ИЛИ активного фильтра;
· полоса дашборда — width-контракт .health-bar i (CSS-transition
  на width), квантование до целого процента, без записи повторов.
Модуль не знает про список и массовые операции: только refs и
getter активного фильтра.
Контракт: createDashboard({refs, getFilter}) → { render, counts, destroy }.
============================================================ */
import store from '../../store.js';
import { FIELDS, FIELD_ICON, issuesOf } from '../../utils/trackHealth.js';
import { icon } from '../../utils/icons.js';
import { esc } from '../../utils/helpers.js';
import { t } from '../../utils/strings.js';

/* Полоса дашборда — тот же width-контракт, что у scan-bar. */
function createDashBar(el) {
  let last = -1;
  return {
    set(pct) {
      const v = Math.round(Math.max(0, Math.min(100, pct)));
      if (v === last || !el) return;
      last = v;
      el.style.width = v + '%';
    },
  };
}

export function createDashboard({ refs, getFilter } = {}) {
  if (!refs || typeof getFilter !== 'function') {
    console.warn('[Health] dashboard: refs/getFilter не заданы — дашборд не смонтирован');
    return { render() {}, counts() { return { total: 0, ok: 0, bad: 0, per: {} }; }, destroy() {} };
  }

  const bar = createDashBar(refs.bar);
  let lastDashSig = '', lastFilterSig = '';

  function counts() {
    const tracks = store.get().library.tracks;
    const per = {}; FIELDS.forEach(f => per[f] = 0);
    let ok = 0;
    for (const tr of tracks) {
      const iss = issuesOf(tr);
      if (!iss.length) ok++;
      for (let i = 0; i < iss.length; i++) per[iss[i]]++;
    }
    return { total: tracks.length, ok, bad: tracks.length - ok, per };
  }

  function render() {
    const c = counts();
    const pct = c.total ? Math.round(c.ok / c.total * 100) : 0;
    const dashSig = `${c.total}|${c.ok}|${c.bad}`;

    if (dashSig !== lastDashSig) {
      lastDashSig = dashSig;
      refs.ringNum.textContent = pct + '%';
      refs.ring.style.setProperty('--pct', pct);
      refs.total.textContent = c.total;
      refs.ok.textContent = c.ok;
      refs.bad.textContent = c.bad;
      bar.set(pct);
    }

    const f = getFilter();
    const filterSig = dashSig + '|' + f + '|' + FIELDS.map(fl => c.per[fl]).join(',');
    if (filterSig === lastFilterSig) return;
    lastFilterSig = filterSig;

    const chips = [
      { k: 'issues', label: t('health.filter.issues'), n: c.bad, ic: 'alert' },
      { k: 'all', label: t('health.filter.all'), n: c.total, ic: 'music' },
      { k: 'complete', label: t('health.filter.complete'), n: c.ok, ic: 'check' },
      ...FIELDS.map(fl => ({ k: fl, label: t('health.issue.' + fl), n: c.per[fl], ic: FIELD_ICON[fl] })),
    ];
    refs.filters.innerHTML = chips.map(ch =>
      `<button class="chip${f === ch.k ? ' is-active' : ''}" data-filter="${ch.k}">${icon(ch.ic)}<span>${esc(ch.label)}</span><span class="chip-n">${ch.n}</span></button>`).join('');
  }

  return {
    render,
    counts,
    destroy() { lastDashSig = ''; lastFilterSig = ''; },
  };
}

export default { createDashboard };