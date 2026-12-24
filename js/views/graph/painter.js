// js/views/graph/painter.js
/* ============================================================
ONYX · ОСТРОВА СВЯЗЕЙ · ОТРИСОВКА (canvas 2D).
Выделено из graph/engine.js по образцу coverPulse/painter.js:
только проходы рисования, никакой физики и состояния экрана.

Порядок слоёв: ореолы островов → связи (соавторство / фит /
альбом-пунктир, мосты — светлый штрих поверх) → узлы (АВАТАР в
круглом клипе, иначе монограмма на цвете острова; кольцо роли =
доля фитов; двойное кольцо объединённого профиля) → подписи LOD.
Фокус гасит не-соседей, поиск — несовпавших.

Палитра приходит из palette.js (токены темы), тайлы аватаров —
из avatars.js через tileOf. DPR ≤ 2 (экономный тир ≤ 1.5).
Экспорт — offscreen 2× с фоном темы.
============================================================ */
import { rgb, rgba, mix, luminance } from '../../utils/color.js';
import { clamp } from '../../utils/helpers.js';
import perf from '../../utils/perf.js';
import { islandPath, initials } from './geometry.js';

const TAU = Math.PI * 2;

export function createPainter(canvas) {
  let ctx = null;
  try { ctx = canvas.getContext('2d'); }
  catch (e) { console.warn('[GraphPainter] ctx:', e && e.message); }
  if (!ctx) return null;

  let W = 0, H = 0, dpr = 1;
  let palette = [];
  let linkPal = { author: { r: 214, g: 214, b: 220 }, feat: { r: 77, g: 163, b: 255 }, album: { r: 255, g: 176, b: 32 } };
  let bg = { r: 10, g: 10, b: 11 };
  let ink = { r: 244, g: 244, b: 245 };
  let muted = { r: 155, g: 155, b: 163 };
  let font = 'Manrope, system-ui, sans-serif';

  function resize(canvasEl, w, h) {
    W = Math.max(1, w); H = Math.max(1, h);
    dpr = Math.min(perf.isLow() ? 1.5 : 2, window.devicePixelRatio || 1);
    canvasEl.width = Math.round(W * dpr);
    canvasEl.height = Math.round(H * dpr);
  }

  function setPalette(pal, links, base) {
    palette = pal || [];
    if (links) linkPal = links;
    if (base) { bg = base.bg; ink = base.ink; muted = base.muted; font = base.font || font; }
  }

  function nodeColor(n, s) {
    if (!palette.length) return ink;
    if (s.params.paletteMode === 'theme') return mix(palette[0], ink, ((n.seed % 100) / 100) * 0.35);
    if (s.params.paletteMode === 'roles') {
      const total = Math.max(1, n.mainCount + n.featCount);
      return mix(palette[0], palette[1], clamp(n.featCount / total, 0, 1));
    }
    return palette[(s.islandOf.get(n.id) || 0) % palette.length];
  }

  function linkColor(l) {
    if (l.dashed) return linkPal.album;
    if (l.author > 0 && l.feat > 0) return mix(linkPal.author, linkPal.feat, 0.5);
    if (l.author > 0) return linkPal.author;
    return linkPal.feat;
  }

  function drawHull(c, isl, s) {
    const pts = [];
    let cx = 0, cy = 0;
    for (const id of isl.members) {
      const n = s.byId.get(id);
      if (!n) continue;
      pts.push(n); cx += n.x; cy += n.y;
    }
    if (!pts.length) return;
    cx /= pts.length; cy /= pts.length;
    const col = palette[isl.id % Math.max(1, palette.length)] || ink;
    islandPath(c, pts, cx, cy, 26, TAU);
    c.fillStyle = rgba(col, s.params.avatars ? 0.055 : 0.075);
    c.fill();
    c.lineWidth = 1.4;
    c.strokeStyle = rgba(col, 0.22);
    c.stroke();
    if (s.cam.k > 0.45 && isl.members.length > 1) {
      let top = pts[0];
      for (const n of pts) if (n.y - n.r < top.y - top.r) top = n;
      c.font = '700 12px ' + font;
      c.textAlign = 'center';
      c.textBaseline = 'alphabetic';
      c.fillStyle = rgba(col, 0.62);
      c.fillText(isl.top, top.x, top.y - top.r - 12);
    }
  }

  function drawScene(c, scale, s) {
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.clearRect(0, 0, W, H);
    c.translate(W / 2, H / 2);
    c.scale(s.cam.k, s.cam.k);
    c.translate(-s.cam.x, -s.cam.y);

    const focus = s.focusId;
    const searching = !!s.query;
    const dimOf = n => {
      if (focus) return s.neighbors.has(n.id) ? 1 : 0.16;
      if (searching) return s.matches.has(n.id) ? 1 : 0.14;
      return 1;
    };

    if (s.params.hulls) for (const isl of s.islands) drawHull(c, isl, s);

    /* Связи + мосты. */
    s.links.forEach((l, i) => {
      const A = s.byId.get(l.source), B = s.byId.get(l.target);
      if (!A || !B) return;
      const incident = focus && (l.source === focus || l.target === focus);
      const wn = clamp((l.vw || 1) / 6, 0, 1);
      let a = 0.2 + 0.4 * wn;
      if (focus && !incident) a *= 0.14;
      if (searching && !focus) a *= (s.matches.has(A.id) || s.matches.has(B.id)) ? 1 : 0.14;
      if (incident) a = Math.min(1, a + 0.45);
      const width = 0.8 + 2.2 * wn + (incident ? 0.7 : 0);
      c.strokeStyle = rgba(linkColor(l), a);
      c.lineWidth = width;
      c.setLineDash(l.dashed ? [6, 5] : []);
      c.beginPath(); c.moveTo(A.x, A.y); c.lineTo(B.x, B.y); c.stroke();
      if (s.params.bridges && s.bridges.has(i)) {
        c.setLineDash([2.5, 4]);
        c.lineWidth = Math.max(1, width * 0.55);
        c.strokeStyle = rgba(ink, Math.min(0.95, a + 0.35));
        c.beginPath(); c.moveTo(A.x, A.y); c.lineTo(B.x, B.y); c.stroke();
      }
    });
    c.setLineDash([]);

    /* Узлы: крупные первыми, мелкие поверх — кликабельны. */
    const ordered = s.nodes.slice().sort((a, b) => b.r - a.r);
    const glowOn = s.params.glow && !perf.isLow();
    for (const n of ordered) {
      const alphaN = dimOf(n);
      const col = nodeColor(n, s);
      const isFocus = n.id === focus;
      const isSel = n.id === s.selectedId;
      const tile = s.params.avatars ? s.tileOf(n) : null;
      c.globalAlpha = alphaN;
      if (glowOn && (isFocus || isSel || n.r > 20 * s.params.nodeScale)) {
        c.shadowColor = rgba(col, 0.55 * alphaN);
        c.shadowBlur = (isFocus || isSel ? 18 : 10) * s.cam.k;
      }
      if (tile) {
        c.save();
        c.beginPath(); c.arc(n.x, n.y, n.r, 0, TAU); c.clip();
        try { c.drawImage(tile, n.x - n.r, n.y - n.r, n.r * 2, n.r * 2); }
        catch (_) { c.fillStyle = rgb(col); c.fill(); }
        c.restore();
      } else {
        c.beginPath(); c.arc(n.x, n.y, n.r, 0, TAU);
        c.fillStyle = rgb(col);
        c.fill();
      }
      c.shadowBlur = 0;
      c.lineWidth = 1.8;
      c.strokeStyle = rgba(col, 0.95);
      c.beginPath(); c.arc(n.x, n.y, n.r, 0, TAU); c.stroke();

      if (!tile) {
        const inkOn = luminance(col) > 0.5 ? bg : ink;
        c.font = '800 ' + Math.max(7, n.r * 0.82) + 'px ' + font;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillStyle = rgba(inkOn, 0.9);
        c.fillText(initials(n.name), n.x, n.y + 0.5);
        c.textBaseline = 'alphabetic';
      }

      /* Кольцо роли: доля треков, где артист — участник (фит). */
      const total = Math.max(1, n.mainCount + n.featCount);
      const share = clamp(n.featCount / total, 0, 1);
      if (share > 0.02 && n.r * s.cam.k > 7) {
        c.beginPath();
        c.arc(n.x, n.y, n.r + 3, -Math.PI / 2, -Math.PI / 2 + share * TAU);
        c.lineWidth = 2;
        c.strokeStyle = rgba(linkPal.feat, 0.9);
        c.stroke();
      }
      if (n.merged) {
        c.beginPath(); c.arc(n.x, n.y, n.r + 6, 0, TAU);
        c.lineWidth = 1.3;
        c.setLineDash([3, 3]);
        c.strokeStyle = rgba(col, 0.85);
        c.stroke();
        c.setLineDash([]);
      }
      if (isSel || isFocus) {
        c.beginPath(); c.arc(n.x, n.y, n.r + (n.merged ? 10 : 7), 0, TAU);
        c.lineWidth = isSel ? 2.4 : 1.6;
        c.strokeStyle = rgba(ink, isSel ? 0.95 : 0.6);
        c.stroke();
      }
      c.globalAlpha = 1;
    }

    /* Подписи (LOD). */
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    for (const n of ordered) {
      if (dimOf(n) < 0.5) continue;
      const isFocus = n.id === focus || (!!focus && s.neighbors.has(n.id));
      const show = s.params.labels === 'all' || isFocus || (s.params.labels === 'auto' && n.r * s.cam.k > 11);
      if (!show) continue;
      const size = clamp(n.r * 0.52, 10, 15);
      if (size * s.cam.k < 6.5) continue;
      c.font = (isFocus ? '800 ' : '600 ') + size + 'px ' + font;
      c.lineWidth = 3;
      c.strokeStyle = rgba(bg, 0.85);
      c.strokeText(n.name, n.x, n.y + n.r + size + 5);
      c.fillStyle = rgba(isFocus ? ink : muted, isFocus ? 1 : 0.9);
      c.fillText(n.name, n.x, n.y + n.r + size + 5);
    }
  }

  return {
    resize,
    setPalette,
    draw(s) { if (W && H) drawScene(ctx, dpr, s); },
    async exportBlob(s) {
      const off = document.createElement('canvas');
      off.width = Math.round(W * 2); off.height = Math.round(H * 2);
      const c = off.getContext('2d');
      c.fillStyle = rgb(bg);
      c.fillRect(0, 0, off.width, off.height);
      drawScene(c, 2, s);
      return new Promise((resolve, reject) => {
        off.toBlob(b => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png');
      });
    },
  };
}

export default { createPainter };