// js/utils/resolveTrack.js
/* ============================================================
ONYX · Единый резолв трека из deep-link контекста роутера.
Порядок: /route/:id → ?id=… → ?file=… (по name или path).
Общий для playerView / editorView / trimmerView.

НОВОЕ: ПРЕЕМСТВЕННОСТЬ id. После переименования файла id
меняется, а записи истории браузера остаются со старым id
(History API не правит чужие записи). Раньше мёртвый id давал
null: Back с редактора показывал пустой экран «Откройте
библиотеку…», а устаревшая закладка — «Трек не найден».
Теперь мёртвый id доводится до живого через utils/trackLineage.

resolveTrackInfo(ctx) → { track, requestedId, viaLineage }:
· track        — живой трек или null;
· requestedId  — что реально просил маршрут (для логов/адреса);
· viaLineage   — id был устаревшим и найден по преемственности
  (плеер по этому флагу понимает: это не «чужой трек», а ТОТ ЖЕ
  самый после rename, и обязан его показать, а не подменить).
resolveTrack(ctx) сохранён 1:1 по сигнатуре — editor/trimmer
не правятся и получают преемственность автоматически.
============================================================ */
import store from '../store.js';
import { currentIdOf } from './trackLineage.js';

function liveById(id) {
  return id ? (store.findTrack(id) || null) : null;
}

function byLineage(id) {
  if (!id) return null;
  const cur = currentIdOf(id);
  if (!cur || cur === id) return null;
  return liveById(cur);
}

function byFile(file) {
  if (!file) return null;
  const list = (store.get().library && store.get().library.tracks) || [];
  return list.find(tr => tr.name === file || tr.path === file) || null;
}

/**
 * @param {{params?:Object, query?:Object}} ctx
 * @returns {{track:Object|null, requestedId:string|null, viaLineage:boolean}}
 */
export function resolveTrackInfo(ctx) {
  const params = (ctx && ctx.params) || {};
  const query = (ctx && ctx.query) || {};
  const requestedId = params.id || query.id || null;

  /* 1) Прямые попадания — как раньше. */
  const direct = liveById(params.id) || liveById(query.id);
  if (direct) return { track: direct, requestedId, viaLineage: false };

  /* 2) Устаревшие id после переименования. */
  const inherited = byLineage(params.id) || byLineage(query.id);
  if (inherited) {
    console.log('[Resolve] маршрут по устаревшему id:', requestedId, '→', inherited.id, inherited.name);
    return { track: inherited, requestedId, viaLineage: true };
  }

  /* 3) Legacy ?file=… */
  const file = query.file;
  const byName = byFile(file);
  if (byName) return { track: byName, requestedId: requestedId || file, viaLineage: false };

  return { track: null, requestedId, viaLineage: false };
}

/** Прежний контракт: трек или null. */
export function resolveTrack(ctx) {
  return resolveTrackInfo(ctx).track;
}

export default { resolveTrack, resolveTrackInfo };