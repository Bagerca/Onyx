// js/views/collections/artistView.js
/* ============================================================
ONYX · Профиль исполнителя (#/artists/:key).
Производная «коллекция»: состав = треки, где артист автор ИЛИ
фитующий (parseCredits). Не персистится — правка тегов мгновенно
меняет состав профиля.
ГЕРОЙ: арт (квадрат со скруглением) → титул → роли → пилюля
имени файла → чипы → действия.
АВАТАР: artistAvatarService тянет картинку, названную именем
артиста, из папки музыки; пока файла нет — пунктирный аватар и
пилюля «CG5.jpg», тап копирует ожидаемое имя файла.
СПИСОК КАК У АЛЬБОМА — ОДИН билдер и ОДНО поведение:
· trackCard.collectionRow — ручка порядка + номер↔живая точка;
· перетаскивание ведёт общий collections/rowOrder.js, порядок
  пишет collectionService.reorderArtist;
· меню строки: «Играть» в очереди экрана + «Выше»/«Ниже»;
· меню шапки ⋮: слушать, вперемешку, вернуть порядок.
Очередь запускается В ПОРЯДКЕ ЭКРАНА, провайдер «найти играющий
трек» ищет по тому же отображаемому списку.
АДАПТИВНАЯ ТЕМА: акцент от главной картинки профиля (аватар
приоритетнее обложки трека), кэш по idbKey/coverKey, токен-защита.
НОВОЕ: ОБЪЕДИНЁННЫЕ ПРОФИЛИ (artistMergeService + mergeDialog).
· группа резолвится по ЛЮБОМУ ключу участника (collectionService
  .artistByKey), канонический URL — первичный ключ;
· герой получает .is-merged: задняя пластина как у альбома +
  РЕАЛЬНЫЙ второй аватар (.col-hero-back); нет второго арта —
  честная пустая пластина; передний арт — первый найденный аватар
  участников, иначе обложка трека (пилюля имени файла остаётся);
· строка «также известен как: …» (.col-hero-aliases) и чип
  «N профилей»; лейбл шапки — «Объединённый профиль»;
· меню ⋮: «Объединить профили…» / «Объединить ещё…» и
  «Разъединить профили» (danger). После смены канонического
  ключа — replace-навигация на него;
· событие 'onyx:artists-changed' перерисовывает экран (отписка
  в cleanup); ручной порядок грузится по каноническому ключу.
============================================================ */
import store from '../../store.js';
import router from '../../router.js';
import player from '../../components/player.js';
import collectionService from '../../services/collectionService.js';
import artistAvatarService from '../../services/artistAvatarService.js';
import locateService from '../../services/locateService.js';
import VirtualList from '../../components/virtualList.js';
import { collectionRow } from '../../components/trackCard.js';
import { createTrackList } from '../../components/trackList.js';
import { createCoverLoader } from '../../components/coverLoader.js';
import { createBackdropLayers } from '../../components/backdropLayers.js';
import { openTrackMenu, trackActions } from '../../components/trackMenu.js';
import { renderEmpty } from '../../components/emptyState.js';
import { sheetMenu, toast } from '../../components/modal.js';
import { icon } from '../../utils/icons.js';
import { $, esc, debounce, fmtTime, copyText } from '../../utils/helpers.js';
import { dominantColor } from '../../utils/backdrop.js';
import { parseColor } from '../../utils/color.js';
import { buildPalette, applyAccentVars, rgbToHex } from '../../utils/accentPalette.js';
import { ADAPTIVE_THEME_ID } from '../../themes.js';
import { artistKey } from '../../utils/credits.js';
import { t, plural } from '../../utils/strings.js';
import { playCollectionTracks } from './shared.js';
import { createRowOrder } from './rowOrder.js';
import { openMergeDialog, confirmUnmerge } from './mergeDialog.js';

/* Кэш доминанты: idbKey аватара / coverKey трека → hex|null. */
const artistAccentCache = new Map();
const ACCENT_CACHE_CAP = 160;
function cacheArtistAccent(key, hex) {
  if (!key) return;
  artistAccentCache.set(key, hex);
  while (artistAccentCache.size > ACCENT_CACHE_CAP) {
    artistAccentCache.delete(artistAccentCache.keys().next().value);
  }
}

/* Имена для перебора аватаров: у объединённой группы — все участники
   (первичное имя первым), у обычной — одно. */
const namesOf = g => (g && g.merged && Array.isArray(g.names) && g.names.length)
  ? g.names
  : [g && g.name].filter(Boolean);

export function mountArtist(outlet, key) {
  const group = () => collectionService.artistByKey(key);
  if (!group()) {
    const el = document.createElement('section');
    el.className = 'view';
    const box = document.createElement('div');
    el.appendChild(box);
    renderEmpty(box, {
      icon: 'user',
      title: t('artists.notFound'),
      actions: [{ label: t('collections.title'), kind: 'primary', onClick: () => router.navigate('/collections') }],
    });
    outlet.appendChild(el);
    return () => {};
  }

  let alive = true, coverToken = 0, playState = '';
  let accentToken = 0;
  /* Отображаемый порядок — единственный источник для очереди,
     меню строки, перетаскивания и поиска играющего трека. */
  let displayed = [];

  const view = document.createElement('section');
  view.className = 'view col-detail';
  view.innerHTML = `
<div class="col-backdrop" aria-hidden="true">
<img data-bd-a alt=""><img data-bd-b alt="">
<i class="col-backdrop-aurora"></i><i class="col-backdrop-dim"></i>
</div>
<header class="view-head col-head">
<button class="icon-btn" data-back aria-label="${esc(t('editor.back'))}">${icon('back')}</button>
<div class="grow"><div class="col-head-label" data-headlabel>${esc(t('artists.label'))}</div></div>
<button class="icon-btn" data-menu aria-label="${esc(t('menu.details'))}">${icon('more')}</button>
</header>
<div class="col-hero">
<div class="col-hero-art is-artist" data-art>
<img class="col-hero-back hidden" data-back-art alt="" aria-hidden="true">
<button class="col-hero-cover is-artist is-empty" data-cover type="button">${icon('user')}</button>
</div>
<div class="col-hero-info">
<h1 class="col-hero-title" data-name></h1>
<div class="col-hero-artist" data-roles></div>
<div class="col-hero-aliases hidden" data-aliases></div>
<button class="col-avatar-file hidden" data-file type="button">${icon('copy')}<span data-file-name></span></button>
<div class="col-meta-chips" data-meta></div>
</div>
<div class="col-hero-actions">
<button class="btn btn-primary col-play" data-play>${icon('play')}<span>${esc(t('collections.play'))}</span></button>
<button class="btn col-side" data-shuffle>${icon('shuffle')}<span class="btn-label">${esc(t('collections.shuffle'))}</span></button>
</div>
</div>
<div class="vlist col-list" data-list></div>
<div class="empty hidden" data-empty></div>`;
  outlet.appendChild(view);

  const listEl = $('[data-list]', view), emptyEl = $('[data-empty]', view);
  const refs = {
    art: $('[data-art]', view), backArt: $('[data-back-art]', view),
    cover: $('[data-cover]', view), name: $('[data-name]', view),
    headLabel: $('[data-headlabel]', view), aliases: $('[data-aliases]', view),
    roles: $('[data-roles]', view), meta: $('[data-meta]', view), play: $('[data-play]', view),
    fileBtn: $('[data-file]', view), fileName: $('[data-file-name]', view),
  };

  const displayedIds = () => displayed.map(tr => tr.id);
  /* playCollectionTracks ждёт объект с trackIds — подменяем порядок. */
  const playOrder = () => {
    const g = group();
    return g ? { ...g, trackIds: displayedIds() } : null;
  };

  /* Первый найденный аватар среди имён группы (порядок = приоритет). */
  async function resolveGroupAvatar(g, isStale = () => false) {
    for (const name of namesOf(g)) {
      if (isStale()) return null;
      try {
        const av = await artistAvatarService.resolve(name);
        if (av) return { ...av, name };
      } catch (e) { console.warn('[Artist] аватар:', name, e && e.message); }
    }
    return null;
  }

  /* ---------- фон: аватар приоритетнее обложки трека ---------- */
  const backdrop = createBackdropLayers({
    a: $('[data-bd-a]', view),
    b: $('[data-bd-b]', view),
    root: view,
    glowVar: '--col-art-glow',
    idOf: g => g.key,
    resolve: async g => {
      const av = await resolveGroupAvatar(g);
      if (av) return collectionService.backdropUrl({ ...g, coverKey: av.idbKey });
      return collectionService.backdropUrl(g);
    },
  });

  /* ---------- адаптивная тема: акцент от главной картинки ---------- */
  const resolvedMode = () => (document.documentElement.dataset.mode === 'light' ? 'light' : 'dark');
  async function applyArtistAccent(g) {
    const mine = ++accentToken;
    const st = store.get().settings;
    if (!g || st.theme !== ADAPTIVE_THEME_ID) { applyAccentVars(view, null); return; }
    const mode = resolvedMode();
    const paint = hex => {
      if (!alive || mine !== accentToken) return;
      applyAccentVars(view, hex ? buildPalette(hex, mode) : null);
    };
    /* Аватар приоритетнее обложки трека — как и в фоне профиля. */
    let url = null, cacheKey = null;
    const av = await resolveGroupAvatar(g, () => !alive || mine !== accentToken);
    if (av) { url = av.url; cacheKey = av.idbKey; }
    if (!alive || mine !== accentToken) return;
    if (!url) {
      const ct = g.coverTrack || null;
      cacheKey = (ct && ct.coverKey) || null;
      try { url = await collectionService.coverUrl(g); }
      catch (e) { console.warn('[Artist] обложка для акцента:', e && e.message); }
      if (!alive || mine !== accentToken) return;
    }
    if (!url) { paint(null); return; }   // нет ни аватара, ни арта — нейтральный
    if (cacheKey && artistAccentCache.has(cacheKey)) { paint(artistAccentCache.get(cacheKey)); return; }
    let hex = null;
    try {
      const css = await dominantColor(url);
      hex = css ? rgbToHex(parseColor(css)) : null;
    } catch (e) { console.warn('[Artist] доминанта:', e && e.message); }
    if (!alive || mine !== accentToken) return;
    cacheArtistAccent(cacheKey, hex);
    paint(hex);
  }
  let accentMo = null;
  try {
    accentMo = new MutationObserver(() => { applyArtistAccent(group()); });
    accentMo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode', 'data-theme'] });
  } catch (e) { console.warn('[Artist] accent observer:', e && e.message); }

  /* ---------- ленивые обложки списка (единый конвейер) ---------- */
  const covers = createCoverLoader({
    onPaint: (tr, url) => {
      const el = listEl.querySelector(`[data-id="${CSS.escape(tr.id)}"] [data-cover]`);
      if (el) el.innerHTML = `<img src="${url}" alt="" loading="lazy">`;
    }
  });
  const vlist = new VirtualList(listEl, (tr, i) => {
    const p = store.get().player;
    return collectionRow(tr, {
      index: i,
      url: covers.urlFor(tr),
      current: p.currentId === tr.id,
      playing: p.playing,
      showAlbum: true,   // у артиста треки с разных пластинок
    });
  }, { keyOf: tr => tr.id });
  vlist.onPaint = items => covers.load(items);

  /* ---------- перестановка: общий с альбомом модуль ---------- */
  async function applyOrder(from, to) {
    const g = group();
    if (!g) return;
    await collectionService.reorderArtist(g.key, from, to, displayedIds());
    render();
  }
  const rowOrder = createRowOrder(listEl, { onReorder: applyOrder });
  async function moveRow(i, dir) {
    const to = i + dir;
    if (to < 0 || to >= displayed.length) return;
    await applyOrder(i, to);
  }

  /* ---------- меню строки: канон + пункты порядка как у альбома ---------- */
  function openRowMenu(i) {
    const tr = displayed[i];
    if (!tr) return;
    openTrackMenu(tr, {
      extras: [
        trackActions.playInQueue(tr, displayedIds()),
        { icon: 'arrowUp', label: t('collections.moveUp'), onClick: () => moveRow(i, -1) },
        { icon: 'arrowDown', label: t('collections.moveDown'), onClick: () => moveRow(i, 1) },
      ],
    });
  }

  const list = createTrackList(listEl, {
    rowSel: '.col-row',
    moreSel: '[data-rmore]',
    onActivate: tid => {
      if (!tid) return;
      const ids = displayedIds();
      if (ids.length) player.setQueue(ids, tid);
    },
    onMore: btn => openRowMenu(Number(btn.dataset.rmore)),
    playing: {
      mode: 'slot',
      slotSel: '[data-num]',
      numberOf: row => String(Number(row.dataset.idx) + 1),
    },
    onCoverError: tid => {
      const tr = store.findTrack(tid);
      if (!tr) return false;
      const ok = covers.retry(tr);
      if (ok) console.warn('[Artist] битый URL обложки, перезапрашиваю:', tr.name);
      return ok;
    },
  });

  function updatePlayButton() {
    const p = store.get().player;
    const g = group();
    const ids = g ? g.trackIds : [];
    const active = !!p.currentId && ids.includes(p.currentId);
    const st = active && p.playing ? 'pause' : 'play';
    if (st === playState) return;
    playState = st;
    refs.play.innerHTML = icon(st === 'pause' ? 'pause' : 'play') + `<span>${esc(st === 'pause' ? t('common.pause') : t('collections.play'))}</span>`;
    refs.play.classList.toggle('is-playing', st === 'pause');
  }

  /* ---------- аватар + ожидаемое имя файла ---------- */
  async function copyExpected() {
    const g = group(); if (!g) return;
    const name = artistAvatarService.expectedFileName(g.name);
    const ok = await copyText(name);
    toast(ok ? t('artists.fileCopied', { name }) : t('artists.copyFail'), ok ? 'success' : 'warning', 6000);
    console.log('[Artist] копирование имени файла аватара:', name, ok ? 'ok' : 'fail');
  }
  refs.cover.addEventListener('click', () => {
    if (refs.cover.classList.contains('is-empty')) copyExpected();
  });
  refs.fileBtn.addEventListener('click', copyExpected);

  /* Передний арт — первый найденный аватар участников; задний —
     второй (только у объединённой группы). Нет аватаров вовсе:
     объединённая — обложка трека (пилюля остаётся), обычная —
     пунктирная тач-цель. URL принадлежат сервисам — не ревокаем. */
  async function paintAvatar(g, token) {
    const stale = () => !alive || token !== coverToken;
    const expected = artistAvatarService.expectedFileName(g.name);
    let front = null, back = null;
    for (const name of namesOf(g)) {
      if (stale()) return;
      let av = null;
      try { av = await artistAvatarService.resolve(name); }
      catch (e) { console.warn('[Artist] аватар:', name, e && e.message); }
      if (stale()) return;
      if (av && !front) front = { ...av, name };
      else if (av && g.merged && !back) back = { ...av, name };
      if (front && (!g.merged || back)) break;
    }
    let usedTrackCover = false;
    if (!front && g.merged) {
      let curl = null;
      try { curl = await collectionService.coverUrl(g); }
      catch (e) { console.warn('[Artist] обложка трека для героя:', e && e.message); }
      if (stale()) return;
      if (curl) { front = { url: curl, idbKey: null, name: null }; usedTrackCover = true; }
    }
    if (stale()) return;

    refs.art.classList.toggle('is-merged', !!g.merged);
    if (back) {
      refs.backArt.src = back.url;
      refs.backArt.classList.remove('hidden');
    } else {
      refs.backArt.classList.add('hidden');
      refs.backArt.removeAttribute('src');
    }

    if (front) {
      refs.cover.innerHTML = `<img src="${front.url}" alt="">`;
      refs.cover.classList.remove('is-empty');
      const label = front.name
        ? t('artists.avatarFromFile', { name: artistAvatarService.expectedFileName(front.name) })
        : g.name;
      refs.cover.title = label;
      refs.cover.setAttribute('aria-label', label);
      if (usedTrackCover) {
        /* Аватара-файла нет — пилюля с ожидаемым именем остаётся. */
        refs.fileName.textContent = expected;
        refs.fileBtn.title = t('artists.copyHint');
        refs.fileBtn.classList.remove('hidden');
      } else {
        refs.fileBtn.classList.add('hidden');
      }
    } else {
      refs.cover.innerHTML = icon('user') + `<span class="col-cover-copy">${icon('copy')}</span>`;
      refs.cover.classList.add('is-empty');
      refs.cover.title = t('artists.copyHint');
      refs.cover.setAttribute('aria-label', t('artists.copyHint'));
      refs.fileName.textContent = expected;
      refs.fileBtn.title = t('artists.copyHint');
      refs.fileBtn.classList.remove('hidden');
    }
  }

  function render() {
    if (!alive) return;
    const g = group();
    if (!g) { router.navigate('/collections'); return; }
    displayed = collectionService.artistTracks(g);
    refs.headLabel.textContent = g.merged ? t('artists.mergedLabel') : t('artists.label');
    refs.name.textContent = g.name;
    refs.roles.textContent = t('artists.roles', { main: g.mainCount, feat: g.featCount });
    const aliases = g.merged
      ? (g.names || []).filter(n => artistKey(n) !== artistKey(g.name))
      : [];
    if (aliases.length) {
      refs.aliases.textContent = t('artists.aliases', { names: aliases.join(' · ') });
      refs.aliases.classList.remove('hidden');
    } else {
      refs.aliases.textContent = '';
      refs.aliases.classList.add('hidden');
    }
    const chips = [];
    if (g.merged) {
      const n = g.memberCount || (g.keys || []).length;
      chips.push(['user', `${n} ${plural('profiles', n)}`]);
    }
    chips.push(
      ['music', `${g.count} ${plural('tracks', g.count)}`],
      ['clock', fmtTime(g.duration)],
      ['disc', `${g.albumCount} ${plural('albums', g.albumCount)}`],
    );
    refs.meta.innerHTML = chips
      .map(([ic, text]) => `<span class="col-meta-chip">${icon(ic)}<span>${esc(text)}</span></span>`)
      .join('');
    const token = ++coverToken;
    paintAvatar(g, token);
    backdrop.update(g);
    applyArtistAccent(g);
    vlist.setItems(displayed);
    const showEmpty = displayed.length === 0;
    listEl.classList.toggle('hidden', showEmpty);
    emptyEl.classList.toggle('hidden', !showEmpty);
    if (showEmpty) {
      renderEmpty(emptyEl, { icon: 'user', title: t('artists.emptyTitle'), text: t('artists.emptyText') });
    }
    updatePlayButton();
    list.refresh();
  }
  const renderDebounced = debounce(render, 150);

  $('[data-back]', view).addEventListener('click', () => router.back('/collections'));
  refs.play.addEventListener('click', () => {
    const p = store.get().player;
    const g = group();
    if (g && p.currentId && g.trackIds.includes(p.currentId)) player.playPause();
    else playCollectionTracks(playOrder());
  });
  $('[data-shuffle]', view).addEventListener('click', () => playCollectionTracks(playOrder(), { shuffle: true }));

  /* ---------- меню шапки: формат альбома + объединение профилей ---------- */
  $('[data-menu]', view).addEventListener('click', () => {
    const g = group();
    if (!g) return;
    const items = [
      { icon: 'play', label: t('collections.play'), onClick: () => playCollectionTracks(playOrder()) },
      { icon: 'shuffle', label: t('collections.shuffle'), onClick: () => playCollectionTracks(playOrder(), { shuffle: true }) },
    ];
    if (collectionService.hasArtistOrder(g.key)) {
      items.push({
        icon: 'refresh',
        label: t('library.sort.title'),
        onClick: async () => {
          await collectionService.resetArtistOrder(g.key);
          render();
          toast(t('library.sort.title'), 'info', 1800);
        },
      });
    }
    items.push({
      icon: 'plus',
      label: g.merged ? t('artists.mergeMore') : t('artists.merge'),
      onClick: () => openMergeDialog(g, {
        onMerged: ng => {
          if (!alive) return;
          const canonical = ng && ng.keys && ng.keys[0];
          if (canonical && canonical !== artistKey(key)) {
            /* Канонический ключ сменился — URL ведём на него (replace,
               чтобы Back не возвращал на устаревший ключ участника). */
            router.navigate('/artists/' + encodeURIComponent(canonical), true);
          } else {
            render();
          }
        },
      }),
    });
    if (g.merged) {
      items.push({
        icon: 'refresh',
        label: t('artists.unmerge'),
        danger: true,
        onClick: () => confirmUnmerge(g, { onDone: () => { if (alive) render(); } }),
      });
    }
    sheetMenu({ title: g.name, items });
  });

  /* ---------- «Найти играющий трек» внутри профиля артиста ---------- */
  function locate(trackId) {
    if (!trackId || !alive) return false;
    const g = group();
    if (!g) return false;
    const tracks = collectionService.artistTracks(g);
    const idx = tracks.findIndex(tr => tr.id === trackId);
    if (idx < 0) return false;
    displayed = tracks;
    vlist.setItems(tracks);
    return locateService.revealInList({ listEl, vlist, index: idx, id: trackId });
  }
  const unLocate = locateService.registerProvider(locate);

  const un1 = store.subscribe(['library'], renderDebounced, s => [s.library.tracks]);
  const un2 = store.subscribe(['player'], updatePlayButton, s => [s.player.currentId, s.player.playing]);
  /* Конфигурация объединения изменилась (здесь или из списка) — перерисовка. */
  const onArtistsChanged = () => renderDebounced();
  window.addEventListener('onyx:artists-changed', onArtistsChanged);

  render();
  /* Сохранённый ручной порядок доезжает из IndexedDB — перерисовываем.
     Ключ — канонический (у объединённой группы порядок живёт под ним). */
  collectionService.loadArtistOrder((group() && group().key) || key)
    .then(() => { if (alive) render(); })
    .catch(e => console.warn('[Artist] порядок треков:', e && e.message));
  console.log('[Artist] профиль открыт:', key);
  // TODO: Future Enhancement — топ-коллаборации артиста чипами (cooc из credits).
  return () => {
    alive = false;
    coverToken++;
    accentToken++;
    if (accentMo) { try { accentMo.disconnect(); } catch (_) { /* noop */ } accentMo = null; }
    applyAccentVars(view, null);
    window.removeEventListener('onyx:artists-changed', onArtistsChanged);
    unLocate();
    un1();
    un2();
    rowOrder.destroy();
    list.destroy();
    vlist.destroy();
    covers.destroy();
    backdrop.destroy();
  };
}

export default { mountArtist };