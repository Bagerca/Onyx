/* ============================================================
ONYX · Полный экран плеера v2.
· Живой фон из обложки (blur + кроссфейд двух слоёв).
· Обложка-герой: «дыхание» и пульс-свечение при игре.
· Marquee для длинных названий (только при переполнении).
· Строка авторства: зелёная запятая между соавторами, «Ft.» перед фитом.
· Пузырь времени над seek при перемотке (transform-only).
· Очередь: количество + суммарное время, автопрокрутка.
· Кнопка «Эквалайзер» → #/equalizer.
============================================================ */
import store from '../store.js';
import router from '../router.js';
import player from '../components/player.js';
import tagService from '../services/tagService.js';
import { queueRow } from '../components/trackCard.js';
import { openModal } from '../components/modal.js';
import { openCollectionPicker } from '../components/collectionPicker.js';
import { creditsHtml, creditsText } from '../utils/credits.js';
import { icon } from '../utils/icons.js';
import { $, esc, fmtTime, clamp, debounce } from '../utils/helpers.js';
import { t, plural } from '../utils/strings.js';

export function mount(outlet, ctx) {
  const P = () => store.get().player;
  const id = ctx.params.id;
  if (id && store.findTrack(id) && id !== P().currentId) player.playTrack(id, { autoplay: true });

  const view = document.createElement('section');
  view.className = 'view player-view';

  /* ---------- Пустое состояние ---------- */
  if (!P().currentId && !(id && store.findTrack(id))) {
    view.innerHTML = `
<div class="empty">
<div class="empty-art">${icon('music')}</div>
<div class="empty-title">${esc(t('player.empty.title'))}</div>
<div class="empty-text">${esc(t('player.empty.text'))}</div>
<div class="empty-actions">
<button class="btn btn-primary" data-lib>${icon('music')}<span>${esc(t('player.empty.cta'))}</span></button>
</div>
</div>`;
    outlet.appendChild(view);
    $('[data-lib]', view).addEventListener('click', () => router.navigate('/library'));
    return () => {};
  }

  /* ---------- Разметка ---------- */
  view.innerHTML = `
<div class="player-backdrop" data-backdrop aria-hidden="true">
<img data-bd-a alt=""><img data-bd-b alt=""><i class="player-backdrop-dim"></i>
</div>
<div class="player-top">
<button class="icon-btn" data-back aria-label="${esc(t('library.group.back'))}">${icon('back')}</button>
<span class="player-top-label">${esc(t('player.nowPlaying'))}</span>
<button class="icon-btn" data-queue aria-label="${esc(t('player.queue'))}">${icon('queue')}</button>
</div>
<div class="player-stage">
<div class="player-cover-wrap" data-cover-wrap>
<i class="player-glow" aria-hidden="true"></i>
<div class="player-cover" data-cover>${icon('music')}<span class="eq is-paused" data-eq><i></i><i></i><i></i></span></div>
</div>
<div class="player-info">
<div class="player-marquee" data-title-wrap><h1 class="player-title" data-title></h1></div>
<div class="player-marquee" data-artist-wrap><div class="player-artist" data-artist></div></div>
<div class="player-tags" data-tags></div>
</div>
<div class="player-seek">
<div class="seek-wrap" data-seek-wrap>
<input class="range" data-seek type="range" min="0" max="100" step="0.1" value="0" aria-label="${esc(t('player.seek'))}">
<output class="seek-bubble" data-bubble aria-hidden="true">0:00</output>
</div>
<div class="player-times"><span data-cur>0:00</span><span data-dur>—:—</span></div>
</div>
<div class="player-controls">
<button class="icon-btn" data-shuffle aria-label="${esc(t('player.shuffle'))}">${icon('shuffle')}</button>
<button class="icon-btn" data-prev aria-label="${esc(t('common.prev'))}">${icon('prev')}</button>
<button class="play-big" data-play aria-label="${esc(t('common.play'))}">${icon('play')}</button>
<button class="icon-btn" data-next aria-label="${esc(t('common.next'))}">${icon('next')}</button>
<span class="repeat-wrap"><button class="icon-btn" data-repeat aria-label="${esc(t('player.repeat'))}">${icon('repeat')}</button><span class="repeat-badge hidden" data-repeat-badge>1</span></span>
</div>
<div class="player-secondary">
<button class="icon-btn" data-mute aria-label="${esc(t('player.mute'))}">${icon('volume')}</button>
<div class="player-volume"><input class="range" data-vol type="range" min="0" max="100" value="85" aria-label="${esc(t('player.volume'))}"></div>
</div>
<div class="player-actions">
<button class="btn btn-s" data-edit>${icon('tag')}<span>${esc(t('player.editTags'))}</span></button>
<button class="btn btn-s" data-trim>${icon('scissors')}<span>${esc(t('player.trim'))}</span></button>
<button class="btn btn-s" data-eq>${icon('wave')}<span>${esc(t('player.equalizer'))}</span></button>
<button class="btn btn-s" data-col>${icon('plus')}<span>${esc(t('collections.addTo'))}</span></button>
</div>
</div>`;
  outlet.appendChild(view);

  const refs = {
    bdA: $('[data-bd-a]', view), bdB: $('[data-bd-b]', view),
    coverWrap: $('[data-cover-wrap]', view), cover: $('[data-cover]', view), eq: $('[data-eq]', view),
    titleWrap: $('[data-title-wrap]', view), title: $('[data-title]', view),
    artistWrap: $('[data-artist-wrap]', view), artist: $('[data-artist]', view),
    tags: $('[data-tags]', view), seekWrap: $('[data-seek-wrap]', view), seek: $('[data-seek]', view),
    bubble: $('[data-bubble]', view), cur: $('[data-cur]', view), dur: $('[data-dur]', view),
    play: $('[data-play]', view), shuffle: $('[data-shuffle]', view),
    repeat: $('[data-repeat]', view), repeatBadge: $('[data-repeat-badge]', view),
    mute: $('[data-mute]', view), vol: $('[data-vol]', view)
  };

  let shownId = null, dragging = false, bdSlot = 0, bubbleTimer = 0, seekW = 0;

  /* ---------- Marquee: замер один раз на трек/ресайз ---------- */
  function setupMarquee(wrap, inner) {
    wrap.classList.remove('is-scrolling');
    inner.style.removeProperty('--marquee-dist');
    inner.style.removeProperty('--marquee-dur');
    requestAnimationFrame(() => {
      try {
        const over = inner.scrollWidth - wrap.clientWidth;
        if (over > 8) {
          const dist = over + 24;
          inner.style.setProperty('--marquee-dist', `-${dist}px`);
          inner.style.setProperty('--marquee-dur', Math.max(6, dist / 42).toFixed(1) + 's');
          wrap.classList.add('is-scrolling');
        }
      } catch (e) { console.warn('[PlayerView] marquee measure', e); }
    });
  }

  function remeasure() {
    setupMarquee(refs.titleWrap, refs.title);
    setupMarquee(refs.artistWrap, refs.artist);
    seekW = 0;
  }

  const onResize = debounce(remeasure, 250);
  window.addEventListener('resize', onResize);
  window.addEventListener('onyx:density', onResize);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (shownId) remeasure(); }).catch(() => {});

  /* ---------- Фон: кроссфейд двух слоёв ---------- */
  function setBackdrop(url) {
    const imgs = [refs.bdA, refs.bdB];
    if (!url) { imgs.forEach(im => { im.classList.remove('is-visible'); im.removeAttribute('src'); }); return; }
    const next = imgs[bdSlot ^ 1], prev = imgs[bdSlot];
    bdSlot ^= 1;
    next.onload = () => { next.classList.add('is-visible'); prev.classList.remove('is-visible'); };
    next.onerror = () => console.warn('[PlayerView] backdrop не загрузился');
    next.src = url;
  }

  /* ---------- Обложка: плавная замена ---------- */
  function setCover(url) {
    const old = Array.from(refs.cover.querySelectorAll('img'));
    if (!url) { old.forEach(im => im.remove()); return; }
    const img = document.createElement('img');
    img.alt = ''; img.style.opacity = '0';
    const reveal = () => {
      requestAnimationFrame(() => { img.style.opacity = '1'; });
      old.forEach(im => { im.style.opacity = '0'; setTimeout(() => im.remove(), 460); });
    };
    img.onload = reveal;
    img.onerror = () => { console.warn('[PlayerView] обложка не загрузилась'); img.remove(); };
    img.src = url;
    if (img.complete && img.naturalWidth > 0) reveal();
    refs.cover.insertBefore(img, refs.eq);
  }

  async function refreshTrack() {
    const tr = store.findTrack(P().currentId); if (!tr) return;
    shownId = tr.id;
    refs.title.textContent = tr.title || tr.name;
    refs.artist.innerHTML = creditsHtml(tr);
    refs.artist.title = creditsText(tr);
    refs.tags.innerHTML = [tr.album, tr.year, tr.genre].filter(Boolean).map(c => `<span class="player-tag">${esc(c)}</span>`).join('');
    remeasure();
    try {
      const url = await tagService.coverUrl(tr);
      if (shownId !== tr.id) return;
      setCover(url);
      setBackdrop(url);
    } catch (e) { console.warn('[PlayerView] cover', e); }
  }

  function setRange(el, pct) { el.style.setProperty('--p', clamp(pct, 0, 100) + '%'); }

  /* ---------- Пузырь времени (позиционирование только transform) ---------- */
  function moveBubble(pct) {
    const d = P().duration || 0;
    refs.bubble.textContent = fmtTime(d * pct / 100);
    if (!seekW) seekW = refs.seekWrap.clientWidth || 0;
    const x = 9 + Math.max(0, seekW - 18) * clamp(pct, 0, 100) / 100;
    refs.bubble.style.setProperty('--bx', x.toFixed(1) + 'px');
    refs.bubble.classList.add('is-on');
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => refs.bubble.classList.remove('is-on'), 900);
  }

  function hideBubble() { clearTimeout(bubbleTimer); refs.bubble.classList.remove('is-on'); }

  /* ---------- Основной refresh ---------- */
  function refresh() {
    const p = P();
    if (!p.currentId) { if (shownId) router.navigate('/player', true); return; }
    if (p.currentId !== shownId) refreshTrack();
    const d = p.duration || 0;
    if (!dragging) {
      const pct = d ? p.position / d * 100 : 0;
      refs.seek.value = pct; setRange(refs.seek, pct);
      refs.cur.textContent = fmtTime(p.position);
    }
    refs.dur.textContent = fmtTime(d);
    refs.play.innerHTML = icon(p.playing ? 'pause' : 'play');
    refs.play.setAttribute('aria-label', t(p.playing ? 'common.pause' : 'common.play'));
    refs.play.classList.toggle('is-playing', p.playing);
    refs.coverWrap.classList.toggle('is-playing', p.playing);
    refs.eq.classList.toggle('is-paused', !p.playing);
    refs.shuffle.classList.toggle('is-on', p.shuffle);
    refs.repeat.classList.toggle('is-on', p.repeat !== 'off');
    refs.repeatBadge.classList.toggle('hidden', p.repeat !== 'one');
    refs.mute.innerHTML = icon(p.muted || p.volume === 0 ? 'mute' : 'volume');
    refs.mute.classList.toggle('is-on', p.muted);
    const volPct = (p.muted ? 0 : p.volume) * 100;
    refs.vol.value = volPct; setRange(refs.vol, volPct);
  }

  /* ---------- Управление ---------- */
  refs.play.addEventListener('click', () => player.playPause());
  $('[data-prev]', view).addEventListener('click', () => player.prev());
  $('[data-next]', view).addEventListener('click', () => player.next());
  refs.shuffle.addEventListener('click', () => player.toggleShuffle());
  refs.repeat.addEventListener('click', () => player.cycleRepeat());
  refs.mute.addEventListener('click', () => player.toggleMute());
  refs.vol.addEventListener('input', e => player.setVolume(Number(e.target.value) / 100));

  refs.seek.addEventListener('pointerdown', () => { seekW = refs.seekWrap.clientWidth || 0; });
  refs.seek.addEventListener('input', e => {
    dragging = true;
    const pct = Number(e.target.value);
    const d = P().duration || 0;
    refs.cur.textContent = fmtTime(d * pct / 100);
    setRange(refs.seek, pct);
    moveBubble(pct);
  });
  refs.seek.addEventListener('change', e => {
    dragging = false;
    player.seek((P().duration || 0) * Number(e.target.value) / 100);
    hideBubble();
  });

  $('[data-back]', view).addEventListener('click', () => router.navigate('/library'));
  $('[data-edit]', view).addEventListener('click', () => { const cid = P().currentId; if (cid) router.navigate('/editor/' + cid); });
  $('[data-trim]', view).addEventListener('click', () => { const cid = P().currentId; if (cid) router.navigate('/trim/' + cid); });
  $('[data-eq]', view).addEventListener('click', () => router.navigate('/equalizer'));
  $('[data-col]', view).addEventListener('click', () => { const cid = P().currentId; if (cid) openCollectionPicker([cid]); });

  /* ---------- Очередь: шапка с итогами + автопрокрутка ---------- */
  $('[data-queue]', view).addEventListener('click', () => {
    const p = P();
    const tracks = p.queue.map(qid => store.findTrack(qid)).filter(Boolean);
    const total = tracks.reduce((s, tr) => s + (tr.duration || 0), 0);
    const body = document.createElement('div');
    body.innerHTML = tracks.length
      ? `<div class="queue-head"><span>${tracks.length} ${plural('tracks', tracks.length)}</span><span class="mono">${fmtTime(total)}</span></div>` +
        tracks.map((tr, i) => queueRow(tr, i, tr.id === p.currentId)).join('')
      : `<p class="muted" style="padding:var(--space-4)">${esc(t('player.queueEmpty'))}</p>`;
    const m = openModal({
      title: t('player.queue'), sheet: true, body,
      actions: tracks.length ? [{ label: t('common.clear'), kind: 'ghost', onClick: close => { player.clearQueue(); close(); } }] : []
    });
    body.addEventListener('click', e => {
      const b = e.target.closest('[data-qid]');
      if (b) { player.playTrack(b.dataset.qid); m.close(); }
    });
    requestAnimationFrame(() => {
      const cur = body.querySelector('.queue-row.is-current');
      if (cur) cur.scrollIntoView({ block: 'center' });
    });
    // TODO: Future Enhancement — свайп-вниз для закрытия очереди (переиспользовать механику sortSheet)
  });

  // TODO: Future Enhancement — добавить '.player-stage' в SCROLL_SEL роутера для памяти прокрутки
  const un = store.subscribe(['player', 'library'], refresh);
  refresh();
  return () => {
    un();
    clearTimeout(bubbleTimer);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('onyx:density', onResize);
  };
}