// js/views/player/backdrop.js
/* ============================================================
   ONYX · Фон экрана: кроссфейд двух слоёв запечённого «стекла».
   Blur уже внутри картинки (utils/backdrop.js, ключ bd2:) —
   per-frame фильтров нет, только opacity на композиторе.
   Аура красится доминантным цветом обложки (--pv-art-glow).
   URL-ы кэширует tagService (LRU) — здесь НЕ ревокаем.
   ============================================================ */
import tagService from '../../services/tagService.js';

function dominantColor(url) {
  return new Promise(resolve => {
    const im = new Image();
    im.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 8;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(im, 0, 0, 8, 8);
        const d = ctx.getImageData(0, 0, 8, 8).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          const w = d[i + 3] / 255;
          r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; n += w;
        }
        if (!n) return resolve(null);
        r = Math.round(r / n); g = Math.round(g / n); b = Math.round(b / n);
        /* лёгкий буст насыщенности, чтобы аура не была серой */
        const mx = Math.max(r, g, b) || 1;
        const k = 1.35;
        r = Math.min(255, Math.round(r / mx * k * mx / 1.0));
        g = Math.min(255, Math.round(g / mx * k * mx / 1.0));
        b = Math.min(255, Math.round(b / mx * k * mx / 1.0));
        resolve(`rgb(${r},${g},${b})`);
      } catch { resolve(null); }
    };
    im.onerror = () => resolve(null);
    im.src = url;
  });
}

export function createBackdrop(refs) {
  let alive = true, token = 0, useA = true;

  async function update(track) {
    const mine = ++token;
    if (!track) { clear(); return; }
    try {
      const bd = await tagService.backdropUrl(track);
      if (!alive || mine !== token) return;
      if (!bd || !bd.url) { clear(); return; }
      const next = useA ? refs.bdB : refs.bdA;
      const prev = useA ? refs.bdA : refs.bdB;
      useA = !useA;
      next.classList.toggle('is-raw', !bd.prebaked);
      next.onload = () => {
        if (!alive || mine !== token) return;
        next.classList.add('is-visible');
        prev.classList.remove('is-visible');
      };
      next.onerror = () => console.warn('[PlayerScreen] фон не загрузился');
      next.src = bd.url;
      const color = await dominantColor(bd.url);
      if (!alive || mine !== token) return;
      if (color) refs.root.style.setProperty('--pv-art-glow', color);
    } catch (e) {
      console.warn('[PlayerScreen] фон не построен:', e && e.message);
      if (alive && mine === token) clear();
    }
  }

  function clear() {
    refs.bdA.classList.remove('is-visible');
    refs.bdB.classList.remove('is-visible');
    refs.root.style.removeProperty('--pv-art-glow');
  }

  /* TODO: Future Enhancement — палитра из 2–3 доминант для
     многоцветной ауры (сейчас один усреднённый цвет). */
  return {
    update,
    clear,
    destroy() { alive = false; token++; clear(); }
  };
}

export default { createBackdrop };