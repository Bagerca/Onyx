// js/views/player/refs.js
/* ============================================================
ONYX · Экран «Сейчас играет»: карта ссылок на узлы разметки.
Выделено из views/playerView.js (паттерн miniPlayer/dom.js и
collections/artist/dom.js): оркестратор не собирает DOM-ссылки
вручную — один владелец карты. Классы и data-атрибуты — контракт
с screenTemplate.js; менять их молча нельзя (JS и CSS связаны
через них).
ИЗМЕНЕНО (ПЕРЕСБОРКА ПЛЕЕРА): + settings (кнопка настроек в
шапке, data-settings), − actions (нижние чипы удалены из
разметки). Остальные ключи перенесены ДОСЛОВНО: потребители
(backdrop/cover/coverPulse/info/progress/transport/queueSheet)
получают те же узлы.
Здесь только DOM-ссылки. Логики нет.
============================================================ */
import { $ } from '../../utils/helpers.js';

/** Ссылки на узлы экрана (root — портал .pv-root). */
export function collectRefs(root) {
  const q = sel => $(sel, root);
  return {
    root,
    bdA: q('[data-bd-a]'), bdB: q('[data-bd-b]'),
    back: q('[data-back]'),
    settings: q('[data-settings]'),
    queueBtn: q('[data-queue]'), qBadge: q('[data-qbadge]'),
    scroll: q('[data-scroll]'),
    coverWrap: q('[data-cover-wrap]'), cover: q('[data-cover]'),
    coverPh: q('[data-cover-ph]'),
    pulseEl: q('[data-cover-pulse]'), pulse: q('[data-pulse]'),
    title: q('[data-title]'), artist: q('[data-artist]'), tags: q('[data-tags]'),
    progress: q('[data-progress]'), seekWrap: q('[data-seek-wrap]'),
    seek: q('[data-seek]'), bubble: q('[data-bubble]'),
    cur: q('[data-cur]'), dur: q('[data-dur]'),
    play: q('[data-play]'), prev: q('[data-prev]'), next: q('[data-next]'),
    shuffle: q('[data-shuffle]'), repeat: q('[data-repeat]'), repeatOne: q('[data-repeat-one]'),
    mute: q('[data-mute]'), vol: q('[data-vol]'),
    volWrap: q('[data-vol-wrap]'), volPct: q('[data-vol-pct]'),
  };
}

export default { collectRefs };