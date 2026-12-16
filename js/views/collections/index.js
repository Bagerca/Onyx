// js/views/collections/index.js
/* ============================================================
ONYX · Коллекции: точка входа экрана.
/collections и /collections/:id → mount (список или деталь).
/artists/:key → mountArtist (производный профиль исполнителя).
Ни списка, ни детали, ни пикера этот файл не знает.
============================================================ */
import { mountList } from './listView.js';
import { mountDetail } from './detailView.js';
import { mountArtist as mountArtistView } from './artistView.js';
export function mount(outlet, ctx) {
const id = ctx && ctx.params && ctx.params.id;
return id ? mountDetail(outlet, id) : mountList(outlet);
}
export function mountArtist(outlet, ctx) {
const key = (ctx && ctx.params && ctx.params.key) || '';
return mountArtistView(outlet, key);
}
export default { mount, mountArtist };