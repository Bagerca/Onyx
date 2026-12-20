// js/views/settings/sections/appearanceSection.js
/* ============================================================
ONYX · Секция «Оформление и язык»: плотность, тема, режим,
язык. Язык объединён с оформлением — это всё «интерфейс».
ТЕМА: список опций приходит из themes.js (порядок массива),
первой стоит основная — Onyx Adaptive. Выбор пользователя
помечается флагом settings.themeChosen: он выключает миграцию
прежнего дефолта (правило живёт в инлайн-бутстрапе index.html),
поэтому явно выбранная зелёная больше никогда не подменяется
адаптивной при следующем запуске. applyTheme сразу перекрашивает
и знак вкладки (utils/brandIcon.js).
ЦВЕТА ТРЕКОВ: вторая карточка — счётчик окрашенных (авто/ручные)
и кнопка «Подобрать цвета автоматически» на всю библиотеку.
· прогресс ЛОКАЛЬНЫЙ (.scan-banner + progressBar width), как у
массовой нормализации имён в healthView: Store.library.scan НЕ
трогаем, иначе scanline соврал бы «Сканирование»;
· отмена между треками; уход с экрана отменяет цикл (cleanup);
· ручные цвета сохраняются, треки без обложки честно считаются
пропущенными — итог показывает все три числа;
· счётчик обновляется по событию 'onyx:trackcolor' и по смене
состава библиотеки, оба через debounce (bulk шлёт событие на
каждый трек — DOM не дёргается 5000 раз).
Карточка видна всегда: цвета — данные, тема лишь потребляет их.
Возврат — DocumentFragment с двумя карточками (паттерн
playbackSection), контракт секции { el, destroy } прежний.
ИЗМЕНЕНО (рефакторинг): карточки получили иконки шапки;
selectRow (тема/язык) теперь стилизованное меню и ОБЯЗАТЕЛЬНО
destroy() в cleanup — иначе реестр dropdown течёт между монтажами.
============================================================ */
import store from '../../../store.js';
import { THEMES, DENSITIES, applyTheme, applyDensity } from '../../../themes.js';
import { sectionCard, segmentedRow, selectRow, infoRow, actionsRow, hintText } from '../../../components/controls.js';
import { createProgressBar } from '../../../components/progressBar.js';
import trackColorService from '../../../services/trackColorService.js';
import { t, setLocale, localeList, fmtNum } from '../../../utils/strings.js';
import { toast, confirmDialog } from '../../../components/modal.js';
import { debounce, esc } from '../../../utils/helpers.js';
const DENSITY_ICON = { auto: 'system', comfortable: 'grid', compact: 'queue' };
const MODE_ICON = { dark: 'moon', light: 'sun', system: 'system' };
export function create() {
const s = () => store.get().settings;
let alive = true;
let busy = false, cancelled = false;
/* ---------- Карточка «Оформление и язык» ---------- */
const card = sectionCard(t('settings.appearance'), 'palette');
const density = segmentedRow({
name: t('settings.density'),
desc: t('settings.densityDesc'),
options: DENSITIES.map(d => ({ value: d, label: t('density.' + d), icon: DENSITY_ICON[d] })),
value: s().density,
onChange: v => { store.setSettings({ density: v }); applyDensity(v); toast(t('density.' + v), 'info', 1400); }
});
const theme = selectRow({
name: t('settings.theme'),
options: THEMES.map(th => ({ value: th.id, label: t(th.nameKey) })),
value: s().theme,
/* themeChosen: явный выбор — миграция дефолта больше не трогает тему. */
onChange: v => {
store.setSettings({ theme: v, themeChosen: true });
applyTheme(v, s().mode);
console.log('[Settings] тема выбрана явно:', v);
}
});
const mode = segmentedRow({
name: t('settings.mode'),
options: ['dark', 'light', 'system'].map(m => ({ value: m, label: t('theme.' + m), icon: MODE_ICON[m] })),
value: s().mode,
onChange: v => { store.setSettings({ mode: v }); applyTheme(s().theme, v); }
});
const language = selectRow({
name: t('settings.language'),
desc: t('settings.languageDesc'),
options: localeList().map(l => ({ value: l.id, label: t(l.nameKey) })),
value: s().language,
onChange: v => { store.setSettings({ language: v }); setLocale(v); }
});
card.add(density, theme, mode, language);
/* ---------- Карточка «Цвета треков» ---------- */
const colorsCard = sectionCard(t('settings.trackColors'), 'eyedropper');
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
colorsCard.add(stat, runActions, banner, hintText(t('settings.trackColorsHint')));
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
const unSettings = store.subscribe(['settings'], () => {
density.set(s().density);
mode.set(s().mode);
theme.set(s().theme);
language.set(s().language);
});
const unLibrary = store.subscribe(['library'], refreshCountDebounced, st => [st.library.tracks]);
const onColorEvent = () => refreshCountDebounced();
window.addEventListener('onyx:trackcolor', onColorEvent);
refreshCount();
/* Ленивая инициализация сервиса: сервис сам ждёт доступ к папке. */
trackColorService.init()
.then(() => { if (alive) refreshCount(); })
.catch(e => console.warn('[Settings] trackColor init:', e && e.message));
return {
el: (() => {
const wrap = document.createDocumentFragment();
wrap.appendChild(card.el);
wrap.appendChild(colorsCard.el);
return wrap;
})(),
destroy() {
alive = false;
cancelled = true;   // цикл остановится между треками (каждый трек атомарен)
unSettings();
unLibrary();
window.removeEventListener('onyx:trackcolor', onColorEvent);
cancelBtn.removeEventListener('click', onCancel);
/* Стилизованные select держат инстансы dropdown — обязательный destroy. */
theme.destroy();
language.destroy();
bar.destroy();
console.log('[Settings] секция оформления размонтирована');
},
};
}