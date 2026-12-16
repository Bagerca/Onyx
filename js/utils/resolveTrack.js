// js/utils/resolveTrack.js
/* ============================================================
ONYX · Единый резолв трека из deep-link контекста роутера.
Порядок: /route/:id → ?id=… → ?file=… (по name или path).
Раньше: дословные копии в editorView и trimmerView + урезанная
версия в playerView. Теперь один источник для всех трёх.
============================================================ */
import store from '../store.js';

/** ctx = { params, query } из роутера. Возвращает track | null. */
export function resolveTrack(ctx) {
  const params = (ctx && ctx.params) || {};
  const query = (ctx && ctx.query) || {};
  if (params.id && store.findTrack(params.id)) return store.findTrack(params.id);
  if (query.id && store.findTrack(query.id)) return store.findTrack(query.id);
  const file = query.file;
  if (file) {
    const list = (store.get().library && store.get().library.tracks) || [];
    return list.find(tr => tr.name === file || tr.path === file) || null;
  }
  return null;
}

export default { resolveTrack };