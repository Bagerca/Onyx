// js/views/graph/avatars.js
/* ============================================================
ONYX · ОСТРОВА СВЯЗЕЙ · АВАТАРЫ УЗЛОВ.
Источник правды — artistAvatarService: файл-аватар лежит рядом с
музыкой и называется именем артиста («CG5.jpg»). Перебор имён —
ОБЩИЙ collections/shared.groupNames (первичное имя первым) плюс
keys группы: участник без треков известен только ключом.

ПАМЯТЬ. Декодированные <img> 512×512 держать нельзя: 300 узлов —
сотни мегабайт. Каждый аватар один раз рисуется в квадратный тайл
96px (72 на экономном тире) и живёт как canvas: ~36 КБ на узел,
потолок 320/160 с LRU-вытеснением. Отрисовка переживает отзыв
objectURL (сервис отзывает их с grace-окном) — битых картинок нет.

URL принадлежат artistAvatarService — модуль их НЕ ревокает.
Дедуп запросов, ограниченный пул, инвалидация по событию кэша.
============================================================ */
import artistAvatarService from '../../services/artistAvatarService.js';
import { groupNames } from '../collections/shared.js';
import { artistKey } from '../../utils/credits.js';
import { createPool } from '../../utils/pool.js';
import { makeCanvas } from '../../utils/image.js';
import perf from '../../utils/perf.js';

export function createGraphAvatars({ onReady = () => {}, limit = null } = {}) {
  const pool = createPool(limit || perf.caps().coversConcurrency);
  const cache = new Map();
  const pending = new Set();
  let alive = true;
  let enabled = true;
  const TILE = perf.isLow() ? 72 : 96;
  const CAP = perf.isLow() ? 160 : 320;

  function namesOf(node) {
    const out = [];
    const seen = new Set();
    for (const raw of [...groupNames(node), ...(node.keys || [])]) {
      const name = String(raw || '').replace(/\s+/g, ' ').trim();
      if (!name) continue;
      const k = artistKey(name);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(name);
    }
    return out;
  }
  const keyOf = node => node.id + '|' + namesOf(node).join(',');

  function trim() {
    while (cache.size > CAP) cache.delete(cache.keys().next().value);
  }

  /** Квадратный тайл: центральный кроп фиксированного размера. */
  function makeTile(url) {
    return new Promise(resolve => {
      const img = new Image();
      let settled = false;
      const finish = ok => {
        if (settled) return;
        settled = true;
        if (!ok) { resolve(null); return; }
        try {
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          if (!w || !h) { resolve(null); return; }
          const side = Math.min(w, h);
          const sx = (w - side) / 2, sy = (h - side) / 2;
          const c = makeCanvas(TILE, TILE);
          const cx = c.getContext('2d');
          cx.imageSmoothingEnabled = true;
          cx.imageSmoothingQuality = 'high';
          cx.drawImage(img, sx, sy, side, side, 0, 0, TILE, TILE);
          resolve(c);
        } catch (e) {
          console.warn('[GraphAvatars] тайл не собран:', e && e.message);
          resolve(null);
        } finally {
          try { img.src = ''; } catch (_) { /* noop */ }
        }
      };
      img.onload = () => finish(true);
      img.onerror = () => finish(false);
      img.decoding = 'async';
      img.src = url;
      if (img.complete && img.naturalWidth > 0) finish(true);
    });
  }

  function load(nodes) {
    if (!alive || !enabled) return;
    for (const node of (nodes || [])) {
      const key = keyOf(node);
      if (cache.has(key) || pending.has(key)) continue;
      pending.add(key);
      const names = namesOf(node);
      pool.push(
        async () => {
          const found = await artistAvatarService.resolveGroup(names, { count: 1 });
          return found[0] || null;
        },
        rec => {
          pending.delete(key);
          if (!alive) return;
          if (!rec || !rec.url) { cache.set(key, { tile: null, url: null }); trim(); return; }
          makeTile(rec.url).then(tile => {
            if (!alive) return;
            cache.set(key, { tile: tile || null, url: rec.url });
            trim();
            if (tile) {
              try { onReady(node.id); }
              catch (e) { console.warn('[GraphAvatars] onReady', e && e.message); }
            }
          });
        }
      );
    }
  }

  function get(node) { return node ? (cache.get(keyOf(node)) || null) : null; }

  return {
    load,
    get,
    getUrl(node) { const e = get(node); return e && e.url ? e.url : null; },
    invalidate() {
      pool.clear();
      cache.clear();
      pending.clear();
      console.log('[GraphAvatars] кэш аватаров сброшен');
    },
    setEnabled(v) { enabled = !!v; },
    get enabled() { return enabled; },
    destroy() {
      alive = false;
      pool.clear();
      cache.clear();
      pending.clear();
    },
  };
}

export default { createGraphAvatars };