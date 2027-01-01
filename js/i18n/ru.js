// js/i18n/ru.js
/* ============================================================
ONYX · Словарь RU — ТОНКИЙ ФАСАД (разбиение по доменам).
Бывший монолит (~570 ключей, 40+ КБ) держал строки всех экранов
сразу: правка одной подписи требовала перезаписи всего файла, а
конфликты правок были вопросом времени. Теперь части лежат в
js/i18n/ru/ по признаку «кто это зовёт»:

  core.js        app/nav, плюрали, theme/density/lang, common,
                 sort, search, toast, error (сквозные строки)
  library.js     library.*
  collections.js collections.*
  artists.js     artists.* (профили, аватары, объединения)
  player.js      player.*, queue.*
  track.js       menu.*, details.* (единое меню трека)
  editor.js      editor.*, picker.*, trackColor.*
  trimmer.js     trimmer.*
  equalizer.js   eq.*
  health.js      health.*
  graph.js       graph.*
  settings.js    settings.*, icons.*
  coverFx.js     coverFx.* — зеркало реестра shaders/

КОНТРАКТ НЕ ИЗМЕНИЛСЯ: default-экспорт — тот же ПЛОСКИЙ объект
«ключ → строка|объект плюралей». utils/strings.js (t/plural/
fallback-цепочка), все вьюхи и scripts/shaders-build.mjs не
правятся и видят ровно прежний словарь.

ПОРЯДОК СЛИЯНИЯ = порядок PARTS; при пересечении ключей побеждает
ПОСЛЕДНЯЯ часть, а в консоль уходит предупреждение с именами обоих
файлов — молчаливая перезапись больше невозможна. Словарь заморожен
поверхностно: это данные только для чтения.

МОДУЛЬ ЧИСТЫЙ: ни DOM, ни Store, ни window — его импортирует Node
при проверке ключей шейдеров (npm run shaders:check).

НОВЫЙ ЯЗЫК: en.js = такой же фасад из en/-частей, причём РАЗРЕЖЕННЫЙ
(fallback на ru уже живёт в strings.js) + одна запись в locales.
НОВЫЙ КЛЮЧ: строка в свою доменную часть; если ключ сквозной — в core.
============================================================ */
import core from './ru/core.js';
import library from './ru/library.js';
import collections from './ru/collections.js';
import artists from './ru/artists.js';
import player from './ru/player.js';
import track from './ru/track.js';
import editor from './ru/editor.js';
import trimmer from './ru/trimmer.js';
import equalizer from './ru/equalizer.js';
import health from './ru/health.js';
import graph from './ru/graph.js';
import settings from './ru/settings.js';
import coverFx from './ru/coverFx.js';

/* Порядок = приоритет слияния (последняя часть побеждает). */
const PARTS = [
  ['core', core],
  ['library', library],
  ['collections', collections],
  ['artists', artists],
  ['player', player],
  ['track', track],
  ['editor', editor],
  ['trimmer', trimmer],
  ['equalizer', equalizer],
  ['health', health],
  ['graph', graph],
  ['settings', settings],
  ['coverFx', coverFx],
];

const dict = {};
const owner = new Map();   // ключ → имя части-владельца (диагностика дублей)
let dupes = 0;

for (const [name, part] of PARTS) {
  if (!part || typeof part !== 'object') {
    console.warn(`[i18n] ru: часть ${name}.js не экспортирует объект — пропущена`);
    continue;
  }
  for (const key of Object.keys(part)) {
    if (owner.has(key)) {
      dupes++;
      console.warn(`[i18n] ru: дубль ключа «${key}» — ${owner.get(key)}.js перезаписан ${name}.js`);
    }
    owner.set(key, name);
    dict[key] = part[key];
  }
}

console.log(`[i18n] ru: ${Object.keys(dict).length} ключей из ${PARTS.length} частей` +
  (dupes ? ` · дублей: ${dupes}` : ''));

/* Словарь — данные только для чтения: случайная мутация из UI
   не должна переживать экран (плюрали внутри остаются объектами). */
export default Object.freeze(dict);