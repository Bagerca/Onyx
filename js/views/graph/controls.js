// js/views/graph/controls.js
/* ============================================================
ONYX · ОСТРОВА СВЯЗЕЙ · ПАНЕЛЬ УПРАВЛЕНИЯ.
Выделено из graphView.js: 18 инструментов занимали треть
оркестратора и не имели отношения к монтажу экрана.

Все строки — ОБЩИЕ фабрики components/controls.js (тот же язык,
что настройки/эквалайзер), маппинг ползунков — ОБЩИЙ graph/prefs.
Панель постоянно видима, изменения применяются сразу: наружу
уходит onChange(имяНастройки, значение) и onAction(имяДействия).
Селекты держат инстансы dropdown — destroy() обязателен.
============================================================ */
import { sectionCard, rangeRow, toggleRow, selectRow, actionsRow, hintText } from '../../components/controls.js';
import { fromSlider, toSlider, physics } from './prefs.js';
import { t } from '../../utils/strings.js';
import { clamp } from '../../utils/helpers.js';

export function createGraphControls({ container, prefs, onChange = () => {}, onAction = () => {} } = {}) {
  if (!container) {
    console.warn('[GraphControls] container не передан — панель не смонтирована');
    return { syncAll() {}, setZoom() {}, destroy() {} };
  }

  const rows = {};
  const selects = [];
  const cards = [];
  const addCard = (title, ic) => {
    const c = sectionCard(title, ic);
    container.appendChild(c.el);
    cards.push(c);
    return c;
  };
  const set = (key, value) => { try { onChange(key, value); } catch (e) { console.error('[GraphControls] onChange', key, e); } };

  /* ---------- Фильтры ---------- */
  const filters = addCard(t('graph.filters'), 'filter');
  rows.minTracks = rangeRow({
    name: t('graph.minTracks'), desc: t('graph.minTracksDesc'),
    value: toSlider.minTracks(prefs.minTracks),
    format: v => String(fromSlider.minTracks(v)),
    onChange: v => set('minTracks', fromSlider.minTracks(v)),
  });
  rows.minLinks = rangeRow({
    name: t('graph.minLinks'), desc: t('graph.minLinksDesc'),
    value: toSlider.minLinks(prefs.minLinks),
    format: v => String(fromSlider.minLinks(v)),
    onChange: v => set('minLinks', fromSlider.minLinks(v)),
  });
  rows.maxNodes = selectRow({
    name: t('graph.maxNodes'), desc: t('graph.maxNodesDesc'),
    options: [120, 240, 360, 500].map(n => ({ value: String(n), label: String(n) })),
    value: String(prefs.maxNodes), boundary: '.graph-side-scroll',
    onChange: v => set('maxNodes', Number(v) || 240),
  });
  rows.feats = toggleRow({
    name: t('graph.feats'), desc: t('graph.featsDesc'), value: prefs.feats,
    onChange: v => set('feats', v),
  });
  rows.albums = toggleRow({
    name: t('graph.albums'), desc: t('graph.albumsDesc'), value: prefs.albums,
    onChange: v => set('albums', v),
  });
  rows.islandFocus = toggleRow({
    name: t('graph.islandFocus'), desc: t('graph.islandFocusDesc'), value: prefs.islandFocus,
    onChange: v => set('islandFocus', v),
  });
  filters.add(rows.minTracks, rows.minLinks, rows.maxNodes, rows.feats, rows.albums, rows.islandFocus);
  selects.push(rows.maxNodes);

  /* ---------- Физика ---------- */
  const phys = addCard(t('graph.physics'), 'wave');
  rows.charge = rangeRow({
    name: t('graph.charge'), desc: t('graph.chargeDesc'), value: prefs.charge,
    format: v => Math.round(v * 100) + '%',
    onChange: v => set('charge', v),
  });
  rows.linkDist = rangeRow({
    name: t('graph.linkDist'), desc: t('graph.linkDistDesc'), value: prefs.linkDist,
    format: v => Math.round(physics.linkDist(v)) + ' px',
    onChange: v => set('linkDist', v),
  });
  rows.gravity = rangeRow({
    name: t('graph.gravity'), desc: t('graph.gravityDesc'), value: prefs.gravity,
    format: v => Math.round(v * 100) + '%',
    onChange: v => set('gravity', v),
  });
  phys.add(rows.charge, rows.linkDist, rows.gravity);

  /* ---------- Вид ---------- */
  const view = addCard(t('graph.view'), 'sparkle');
  rows.zoom = rangeRow({
    name: t('graph.zoom'), value: prefs.zoom,
    format: v => Math.round(fromSlider.zoom(v) * 100) + '%',
    onChange: v => set('zoom', v),
  });
  rows.nodeScale = rangeRow({
    name: t('graph.nodeScale'), desc: t('graph.nodeScaleDesc'), value: prefs.nodeScale,
    format: v => physics.nodeScale(v).toFixed(2) + '×',
    onChange: v => set('nodeScale', v),
  });
  rows.sizeBy = selectRow({
    name: t('graph.sizeBy'),
    options: ['tracks', 'links', 'albums'].map(k => ({ value: k, label: t('graph.sizeBy.' + k) })),
    value: prefs.sizeBy, boundary: '.graph-side-scroll',
    onChange: v => set('sizeBy', v),
  });
  rows.labels = selectRow({
    name: t('graph.labels'),
    options: ['auto', 'all', 'none'].map(k => ({ value: k, label: t('graph.labels.' + k) })),
    value: prefs.labels, boundary: '.graph-side-scroll',
    onChange: v => set('labels', v),
  });
  rows.palette = selectRow({
    name: t('graph.palette'),
    options: ['islands', 'roles', 'theme'].map(k => ({ value: k, label: t('graph.palette.' + k) })),
    value: prefs.palette, boundary: '.graph-side-scroll',
    onChange: v => set('palette', v),
  });
  rows.avatars = toggleRow({
    name: t('graph.avatars'), desc: t('graph.avatarsDesc'), value: prefs.avatars,
    onChange: v => set('avatars', v),
  });
  rows.glow = toggleRow({
    name: t('graph.glow'), desc: t('graph.glowDesc'), value: prefs.glow,
    onChange: v => set('glow', v),
  });
  rows.hulls = toggleRow({
    name: t('graph.hulls'), desc: t('graph.hullsDesc'), value: prefs.hulls,
    onChange: v => set('hulls', v),
  });
  rows.bridges = toggleRow({
    name: t('graph.bridges'), desc: t('graph.bridgesDesc'), value: prefs.bridges,
    onChange: v => set('bridges', v),
  });
  view.add(rows.zoom, rows.nodeScale, rows.sizeBy, rows.labels, rows.palette,
    rows.avatars, rows.glow, rows.hulls, rows.bridges);
  selects.push(rows.sizeBy, rows.labels, rows.palette);

  /* ---------- Действия ---------- */
  const actions = actionsRow([
    { icon: 'shuffle', label: t('graph.reshuffle'), onClick: () => onAction('shuffle') },
    { icon: 'refresh', label: t('graph.reset'), onClick: () => onAction('reset') },
    { icon: 'user', label: t('graph.avatarsReload'), onClick: () => onAction('avatars') },
    { icon: 'download', label: t('graph.export'), kind: 'primary', onClick: () => onAction('export') },
  ]);
  container.appendChild(actions.nodes[0]);
  container.appendChild(hintText(t('graph.hint')).nodes[0]);

  /* Эхо зума от колеса/pinch не должно дёргать ползунок под пальцем. */
  let zoomGuard = false;

  return {
    syncAll(p) {
      rows.minTracks.set(toSlider.minTracks(p.minTracks));
      rows.minLinks.set(toSlider.minLinks(p.minLinks));
      rows.maxNodes.set(String(p.maxNodes));
      rows.feats.set(p.feats);
      rows.albums.set(p.albums);
      rows.islandFocus.set(p.islandFocus);
      rows.charge.set(p.charge);
      rows.linkDist.set(p.linkDist);
      rows.gravity.set(p.gravity);
      rows.zoom.set(p.zoom);
      rows.nodeScale.set(p.nodeScale);
      rows.sizeBy.set(p.sizeBy);
      rows.labels.set(p.labels);
      rows.palette.set(p.palette);
      rows.avatars.set(p.avatars);
      rows.glow.set(p.glow);
      rows.hulls.set(p.hulls);
      rows.bridges.set(p.bridges);
    },
    setZoom(k) {
      if (zoomGuard) return;
      zoomGuard = true;
      rows.zoom.set(clamp(toSlider.zoom(k), 0, 1));
      zoomGuard = false;
    },
    destroy() {
      selects.forEach(s => { try { s.destroy(); } catch (e) { console.warn('[GraphControls] destroy', e && e.message); } });
      cards.forEach(c => { try { c.el.remove(); } catch (_) { /* noop */ } });
    },
  };
}

export default { createGraphControls };