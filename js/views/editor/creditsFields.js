// js/views/editor/creditsFields.js
/* ============================================================
ONYX · Авторство редактора: три чип-инпута + коллаборации.
Выделено из editorView.js. Здесь живут ТОЛЬКО поля авторства:
· Авторы / При участии / Альбомы — components/chipInput.js
  (тап по чипу копирует имя, крестик удаляет, аватарки чипов и
  подсказок берутся из общего резолвера suggestArt);
· подсказки — utils/credits.suggestFromIndex по индексу библиотеки;
· «Замечен в коллаборациях» — collabsFromIndex, тап добавляет
  автора в фиты.
Массивы имён принадлежат этому модулю; наружу отдаются КОПИИ
(getters), чтобы черновик не мог их мутировать в обход чипов.
Классы, data-атрибуты, placeholders и порядок полей прежние.
Контракт: createCreditsFields({refs, index, initial, art, onChange})
→ { artists, featured, albums, refreshCollabs, destroy }.
============================================================ */
import { chipInput } from '../../components/chipInput.js';
import { esc } from '../../utils/helpers.js';
import { suggestFromIndex, collabsFromIndex } from '../../utils/credits.js';

export function createCreditsFields({ refs, index, initial, art, onChange = () => {} } = {}) {
  if (!refs || !index) {
    console.warn('[Editor] creditsFields: refs/index не переданы — поля не смонтированы');
    return {
      get artists() { return []; },
      get featured() { return []; },
      get albums() { return []; },
      refreshCollabs() {},
      destroy() {},
    };
  }

  let artists = [...((initial && initial.artists) || [])];
  let featured = [...((initial && initial.featured) || [])];
  let albums = [...((initial && initial.albums) || [])];

  const notify = () => { try { onChange(); } catch (e) { console.error('[Editor] credits onChange', e); } };

  const artistsInput = chipInput({
    placeholder: 'Имя исполнителя…', label: 'Исполнитель', values: artists,
    suggest: (q, used) => suggestFromIndex(index.artists, q, used),
    onChange: v => { artists = v; notify(); },
    avatar: art ? art.artistCover : null, avatarIcon: 'user',
  });

  const featuredInput = chipInput({
    placeholder: 'Кто участвует…', label: 'При участии', values: featured,
    suggest: (q, used) => suggestFromIndex(index.artists, q, used),
    onChange: v => { featured = v; notify(); },
    avatar: art ? art.artistCover : null, avatarIcon: 'user',
  });

  const albumsInput = chipInput({
    placeholder: 'Название альбома…', label: 'Альбом', values: albums,
    suggest: (q, used) => suggestFromIndex(index.albums, q, used),
    onChange: v => { albums = v; notify(); },
    avatar: art ? art.albumCover : null, avatarIcon: 'disc',
  });

  refs.fArtists.appendChild(artistsInput.el);
  refs.fFeatured.appendChild(featuredInput.el);
  refs.fAlbums.appendChild(albumsInput.el);

  /* ---------- коллаборации: кто уже встречался рядом с авторами ---------- */
  function refreshCollabs() {
    const list = collabsFromIndex(index, artists, featured, 6);
    refs.collabs.classList.toggle('hidden', !list.length);
    refs.collabsRow.innerHTML = list.map(c =>
      `<button type="button" class="chip" data-collab="${esc(c.name)}"><span>${esc(c.name)}</span><b>${c.count}</b></button>`
    ).join('');
  }

  const onCollabClick = e => {
    const b = e.target.closest('[data-collab]');
    if (b) featuredInput.add(b.dataset.collab);
  };
  refs.collabsRow.addEventListener('click', onCollabClick);

  refreshCollabs();

  return {
    get artists() { return [...artists]; },
    get featured() { return [...featured]; },
    get albums() { return [...albums]; },
    refreshCollabs,
    destroy() {
      refs.collabsRow.removeEventListener('click', onCollabClick);
      artistsInput.destroy();
      featuredInput.destroy();
      albumsInput.destroy();
    },
  };
}

export default { createCreditsFields };