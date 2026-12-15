// js/views/player/cover.js
/* ============================================================
   ONYX · Обложка: ленивая загрузка, плейсхолдер, EQ-индикатор,
   3D-наклон (только transform, гасится в eco-тире и при
   prefers-reduced-motion). Гонки загрузки гасятся токеном.
   ============================================================ */
import tagService from '../../services/tagService.js';

export function createCover(refs) {
  let alive = true, token = 0, img = null;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const lowPerf = () => document.documentElement.dataset.perf === 'low';

  function placeholder(on) {
    refs.coverPh.classList.toggle('hidden', !on);
  }

  function setUrl(url) {
    if (img) { img.remove(); img = null; }
    if (!url) { placeholder(true); return; }
    const el = document.createElement('img');
    el.alt = '';
    el.decoding = 'async';
    el.onload = () => placeholder(false);
    el.onerror = () => {
      console.warn('[PlayerScreen] обложка не загрузилась');
      el.remove();
      if (img === el) img = null;
      placeholder(true);
    };
    el.src = url;
    refs.cover.insertBefore(el, refs.eq);
    img = el;
  }

  async function update(track) {
    const mine = ++token;
    if (!track) { setUrl(null); return; }
    try {
      await tagService.ensureCover(track);
      if (!alive || mine !== token) return;
      const url = await tagService.coverUrl(track);
      if (!alive || mine !== token) return;
      setUrl(url || null);
    } catch (e) {
      console.warn('[PlayerScreen] обложка недоступна:', e && e.message);
      if (alive && mine === token) setUrl(null);
    }
  }

  /* - 3D-наклон: только transform, без layout-записей - */
  const onMove = e => {
    if (reduce || lowPerf() || e.pointerType === 'touch') return;
    const r = refs.coverWrap.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    refs.coverWrap.style.transform =
      `perspective(700px) rotateX(${(-y * 4).toFixed(2)}deg) rotateY(${(x * 4).toFixed(2)}deg)`;
  };
  const onLeave = () => { refs.coverWrap.style.transform = ''; };
  refs.coverWrap.addEventListener('pointermove', onMove);
  refs.coverWrap.addEventListener('pointerleave', onLeave);

  function setPlaying(on) { refs.eq.classList.toggle('is-paused', !on); }

  /* TODO: Future Enhancement — наклон по гироскопу (DeviceOrientation)
     с запросом разрешения на iOS/Android, если появится web-версия. */
  return {
    update,
    setPlaying,
    destroy() {
      alive = false; token++;
      refs.coverWrap.removeEventListener('pointermove', onMove);
      refs.coverWrap.removeEventListener('pointerleave', onLeave);
      if (img) { img.remove(); img = null; }
    }
  };
}

export default { createCover };