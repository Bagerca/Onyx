// js/views/collections/artist/avatars.js
/* ============================================================
ONYX · Аватары объединённого профиля — шторка управления.
ЗАЧЕМ: после объединения профилей отдельной страницы у второго
ника больше нет (artistByKey резолвит любой ключ в группу), а
тач-цель обложки копирует только ОТОБРАЖАЕМОЕ имя. Узнать имя
файла для второго участника было негде — картинку ему добавить
невозможно. Здесь список всех имён группы с состоянием файла:
· check  — файл-аватар есть;
· copy   — файла нет, тап копирует ожидаемое имя (<Ник>.jpg);
· последний пункт — «Пересканировать», чтобы положенный файл
  подхватился без похода в настройки.
Разметка — ОБЩИЙ components/modal.sheetMenu (.sheet-item), новых
CSS-классов нет. Presence-проверка — artistAvatarService.hasFile
(по индексу, БЕЗ создания objectURL — утечек нет).
Список имён: отображаемое имя группы (это тоже слот аватара),
затем names/members с корректным регистром, затем keys — участник
без треков в текущей библиотеке известен только ключом (lowercase);
matchKey регистронезависим, поэтому файл с таким именем найдётся.
Контракт: openAvatarsSheet(group) → Promise<void>.
============================================================ */
import artistAvatarService from '../../../services/artistAvatarService.js';
import fileService from '../../../services/fileService.js';
import { sheetMenu, toast } from '../../../components/modal.js';
import { copyText } from '../../../utils/helpers.js';
import { artistKey } from '../../../utils/credits.js';
import { t } from '../../../utils/strings.js';

/** Все имена, на которые группа отзывается (дедуп по artistKey). */
function participantNames(group) {
  const out = [];
  const seen = new Set();
  const push = raw => {
    const name = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!name) return;
    const k = artistKey(name);
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push(name);
  };
  push(group.name);
  (group.names || []).forEach(push);
  (group.members || []).forEach(m => push(m && m.name));
  (group.keys || []).forEach(push);
  return out;
}

async function copyExpected(name) {
  const file = artistAvatarService.expectedFileName(name);
  let ok = false;
  try { ok = await copyText(file); }
  catch (e) { console.warn('[ArtistAvatars] копирование имени файла:', file, e && e.message); }
  toast(ok ? t('artists.fileCopied', { name: file }) : t('artists.copyFail'), ok ? 'success' : 'warning', 6000);
  console.log('[ArtistAvatars] копирование имени файла аватара:', file, ok ? 'ok' : 'fail');
}

async function rescanLibrary() {
  try {
    console.log('[ArtistAvatars] пересканирование папки по запросу');
    await fileService.rescan();
  } catch (e) {
    console.error('[ArtistAvatars] пересканирование не удалось:', e);
    toast(t('artists.avatarsRescanFail'), 'error');
  }
}

/**
 * Шторка «Аватары профилей». Вызывается с страницы объединённого
 * профиля (тап по обложке героя или пункт меню шапки).
 * @param {Object} group профиль из collectionService.artistByKey
 */
export async function openAvatarsSheet(group) {
  if (!group) {
    console.warn('[ArtistAvatars] группа не передана — шторка не открыта');
    return;
  }
  const names = participantNames(group);
  if (!names.length) {
    console.warn('[ArtistAvatars] у профиля нет имён:', group.key);
    return;
  }

  const items = [];
  for (const name of names) {
    let has = false;
    try { has = await artistAvatarService.hasFile(name); }
    catch (e) { console.warn('[ArtistAvatars] проверка файла:', name, e && e.message); }
    items.push({
      icon: has ? 'check' : 'copy',
      label: has ? t('artists.avatarsHas', { name }) : t('artists.avatarsAdd', { name }),
      onClick: () => copyExpected(name),
    });
  }
  items.push({ icon: 'refresh', label: t('settings.rescan'), onClick: rescanLibrary });

  console.log('[ArtistAvatars] шторка открыта:', group.name, '· имён', names.length);
  sheetMenu({ title: t('artists.avatarsTitle'), items });
}

export default { openAvatarsSheet };