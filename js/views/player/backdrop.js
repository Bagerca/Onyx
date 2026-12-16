// js/views/player/backdrop.js
/* ============================================================
ONYX · Фон экрана «Сейчас играет» — ТОНКИЙ АДАПТЕР.
Вся технология вынесена и общая с альбомом/профилем:
· данные: tagService.backdropUrl → utils/backdrop.resolveBackdrop
  (память → IndexedDB bd2: → запекание, дедуп, fallback .is-raw);
· поведение слоёв: components/backdropLayers.js (кроссфейд,
  гашение чужого фона, таймаут, аура --pv-art-glow).
Здесь只剩 связка «субъект = свежий трек из Store».
============================================================ */
import store from '../../store.js';
import tagService from '../../services/tagService.js';
import { createBackdropLayers } from '../../components/backdropLayers.js';
export function createBackdrop(refs) {
return createBackdropLayers({
a: refs && refs.bdA,
b: refs && refs.bdB,
root: (refs && refs.root) || document.documentElement,
glowVar: '--pv-art-glow',
idOf: tr => tr.id,
resolve: tr => tagService.backdropUrl(store.findTrack(tr.id) || tr),
});
}
export default { createBackdrop };