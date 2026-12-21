// js/views/collections/artist/avatar.js
/* ============================================================
ONYX · Профиль исполнителя: аватар героя + копирование имени.
Выделено из artistView (paintAvatar + copyExpected + флаг
coverCopiesName + клик по обложке + токен устаревания).
Правила:
· передний арт — первый найденный аватар участников, задний —
  второй (только у объединённой группы);
· настоящий файл-аватар → подсказка = имя файла;
· файла нет → пунктирная тач-цель + бейдж copy.
Перебор имён участников один на приложение —
artistAvatarService.resolveGroup (дедуп и grace-revoke внутри).
URL принадлежат сервисам — модуль их НЕ ревокает.
ИЗМЕНЕНО (ФИКС «объединил два профиля без картинок — на месте
аватара автора стоит обложка одного из трека»):
прежняя версия подставляла обложку трека группы, когда у
объединённого профиля не найдено НИ ОДНОГО файла-аватара.
Это выдавало случайную запись за лицо исполнителя. Правило ОДНО
для любого профиля: есть файл-аватар → показываем его; файла нет
→ честный пунктирный плейсхолдер + copy-бейдж. Пластина
.is-merged::before сохранена. Обложка трека остаётся в фоне
экрана и адаптивном акценте (resolvePrimary) — не менялось.
НОВОЕ: ТАП ПО ОБЛОЖКЕ ОБЪЕДИНЁННОГО ПРОФИЛЯ = УПРАВЛЕНИЕ АВАТАРАМИ.
Прежде при найденном арте тап был инертен, а в пустом состоянии
копировалось только отображаемое имя — добавить картинку второму
участнику было неоткуда. Теперь у merged-группы тап открывает
шторку «Аватары профилей» (хук onManageAvatars из artistView),
где видно состояние файла каждого участника и копируется его
ожидаемое имя. ОДИНОЧНЫЙ профиль ведёт себя ровно как раньше
(копирование имени, пока файла нет). Новых CSS-классов нет:
курсор-указатель для merged ставится инлайн на саму тач-цель.
Контракт: createArtistAvatar({refs, getGroup, onManageAvatars})
→ { paint(group), resolvePrimary(group, isStale), destroy() }.
============================================================ */
import artistAvatarService from '../../../services/artistAvatarService.js';
import { icon } from '../../../utils/icons.js';
import { copyText } from '../../../utils/helpers.js';
import { toast } from '../../../components/modal.js';
import { t } from '../../../utils/strings.js';
import { groupNames } from '../shared.js';

export function createArtistAvatar({ refs, getGroup, onManageAvatars = null } = {}) {
  if (!refs || typeof getGroup !== 'function') {
    console.warn('[Artist] avatar: refs/getGroup не заданы — блок не смонтирован');
    return { paint() {}, async resolvePrimary() { return null; }, destroy() {} };
  }

  let alive = true;
  let token = 0;
  /* Нет файла-аватара → тап по обложке копирует ожидаемое имя.
     Шаблон стартует пунктирным плейсхолдером (is-empty), поэтому до
     первой отрисовки тап копирует — поведение прежней версии 1:1. */
  let coverCopiesName = true;

  async function copyExpected() {
    const g = getGroup();
    if (!g) return;
    const name = artistAvatarService.expectedFileName(g.name);
    let ok = false;
    try { ok = await copyText(name); }
    catch (e) { console.warn('[Artist] копирование имени файла:', e && e.message); }
    if (!alive) return;
    toast(ok ? t('artists.fileCopied', { name }) : t('artists.copyFail'), ok ? 'success' : 'warning', 6000);
    console.log('[Artist] копирование имени файла аватара:', name, ok ? 'ok' : 'fail');
  }

  /* Объединённый профиль → шторка аватаров; одиночный → прежнее копирование. */
  const onClick = () => {
    const g = getGroup();
    if (g && g.merged && typeof onManageAvatars === 'function') {
      try { onManageAvatars(g); }
      catch (e) { console.error('[Artist] шторка аватаров не открылась:', e); }
      return;
    }
    if (coverCopiesName) copyExpected();
  };
  refs.cover.addEventListener('click', onClick);

  /** Первый найденный аватар группы — для фона и акцента экрана. */
  async function resolvePrimary(g, isStale = null) {
    if (!g) return null;
    const found = await artistAvatarService.resolveGroup(groupNames(g), { count: 1, isStale });
    return found[0] || null;
  }

  async function paint(g) {
    if (!g || !alive) return;
    const mine = ++token;
    const stale = () => !alive || mine !== token;
    const expected = artistAvatarService.expectedFileName(g.name);
    const copyHint = t('artists.copyHintFile', { name: expected });
    const found = await artistAvatarService.resolveGroup(groupNames(g), {
      count: g.merged ? 2 : 1,
      isStale: stale,
    });
    if (stale()) return;

    const front = found[0] || null;
    const back = g.merged ? (found[1] || null) : null;

    refs.art.classList.toggle('is-merged', !!g.merged);
    /* Тач-цель объединённого профиля активна всегда (шторка аватаров). */
    refs.cover.style.cursor = g.merged ? 'pointer' : '';

    if (back) {
      refs.backArt.src = back.url;
      refs.backArt.classList.remove('hidden');
    } else {
      refs.backArt.classList.add('hidden');
      refs.backArt.removeAttribute('src');
    }

    if (front) {
      /* Настоящий файл-аватар: подсказка — имя файла (+ управление у merged). */
      coverCopiesName = false;
      refs.cover.innerHTML = `<img src="${front.url}" alt="">`;
      refs.cover.classList.remove('is-empty');
      const base = front.name
        ? t('artists.avatarFromFile', { name: artistAvatarService.expectedFileName(front.name) })
        : g.name;
      const label = g.merged ? base + ' · ' + t('artists.avatarsHint') : base;
      refs.cover.title = label;
      refs.cover.setAttribute('aria-label', label);
    } else {
      /* Аватара нет: пунктирная тач-цель. Обложку трека НЕ подставляем. */
      coverCopiesName = true;
      refs.cover.innerHTML = icon('user') + `<span class="col-cover-copy">${icon('copy')}</span>`;
      refs.cover.classList.add('is-empty');
      const label = g.merged ? t('artists.avatarsHint') : copyHint;
      refs.cover.title = label;
      refs.cover.setAttribute('aria-label', label);
    }
  }

  return {
    paint,
    resolvePrimary,
    destroy() {
      alive = false;
      token++;
      refs.cover.removeEventListener('click', onClick);
      refs.cover.style.cursor = '';
    },
  };
}

export default { createArtistAvatar };