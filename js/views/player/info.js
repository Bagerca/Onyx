// js/views/player/info.js
/* ============================================================
ONYX · Инфо-блок экрана «Сейчас играет».
Выделено из views/playerView.js (партия C · шов 4) по образцу
collections/artist/hero.js: заголовок, авторство, чипы, бейдж
очереди. Оркестратор решает КОГДА красить, модуль — ЧТО писать.
Владеет контроллером заголовка (player/title.js): бегущая строка,
замер переполнения, пауза по тапу — его жизненный цикл здесь.
ПОВЕДЕНИЕ 1:1, ДОСЛОВНО:
· год выпуска НЕ выводится — в чипах только альбом и жанр;
· имена авторов кликабельны (creditsHtml link:true → [data-artist]),
делегированный клик по ним остаётся в оркестраторе;
· title-атрибут авторства = creditsText (полная строка);
· бейдж очереди: 0 → hidden, >99 → '99+';
· title.refresh() в конце — теги могли изменить высоту строки.
Классы .pv-tag/.pv-artist/.pv-queue-badge не менялись.
ИЗМЕНЕНО (партия U2): paint мемоизируется сигнатурой ВСЕХ входов
(id, title/name, artist, artists, featured, album, albums, genre,
длина очереди). refreshTrack зовётся на каждый батч тегов — без
мемо artist.innerHTML/tags.innerHTML пересобирались по кругу,
сбрасывая hover/focus на кликабельных именах авторов. Сигнатура
не изменилась → DOM не трогаем вовсе.
Контракт: createInfo({refs}) → { paint(track), refresh(), destroy() }.
============================================================ */
import { creditsHtml, creditsText } from '../../utils/credits.js';
import { esc } from '../../utils/helpers.js';
import { createTitle } from './title.js';
import * as cmd from './adapter.js';

export function createInfo({ refs } = {}) {
  if (!refs) {
    console.warn('[PlayerScreen] info: refs не переданы — блок не смонтирован');
    return { paint() {}, refresh() {}, destroy() {} };
  }
  const title = createTitle(refs.title);
  let lastSig = null;

  /* Сигнатура всех входов покраски: unchanged → ноль DOM-записей. */
  function sigOf(tr) {
    const q = (cmd.state().queue || []).length;
    return [
      tr.id,
      tr.title || tr.name || '',
      tr.artist || '',
      (tr.artists || []).join(','),
      (tr.featured || []).join(','),
      tr.album || '',
      (tr.albums || []).join('/'),
      tr.genre || '',
      q,
    ].join('|');
  }

  function paint(tr) {
    if (!tr) return;
    const sig = sigOf(tr);
    if (sig === lastSig) return;
    lastSig = sig;
    title.set(tr.title || tr.name || '');
    refs.artist.innerHTML = creditsHtml(tr, { link: true });
    refs.artist.title = creditsText(tr);
    /* Год выпуска на экране плеера не показываем — только альбом и жанр. */
    refs.tags.innerHTML = [tr.album, tr.genre]
      .filter(Boolean)
      .map(c => `<span class="pv-tag">${esc(c)}</span>`)
      .join('');
    const n = (cmd.state().queue || []).length;
    refs.qBadge.hidden = n === 0;
    refs.qBadge.textContent = n > 99 ? '99+' : String(n);
    /* Теги могли изменить высоту строки инфо — перепроверяем хвост. */
    title.refresh();
  }
  return {
    paint,
    refresh() { title.refresh(); },
    destroy() { title.destroy(); },
  };
}
export default { createInfo };