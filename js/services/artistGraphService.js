// js/services/artistGraphService.js
/* ============================================================
ONYX · ОСТРОВА СВЯЗЕЙ — ТОНКИЙ ФАСАД.
Путь импорта прежний, состав ключей прежний: потребители
(graphView) не знают о внутренностях.
Карта подмодулей (js/services/graph/):
model.js     buildGraph — узлы/пары из тегов и merge-групп
topology.js  filterLinks / computeIslands / findBridges / degrees
Инвариант: зависимости однонаправленные, topology чист и ничего
не импортирует — циклов не возникает.
============================================================ */
import { buildGraph } from './graph/model.js';
import { filterLinks, computeIslands, findBridges, degrees } from './graph/topology.js';

export { buildGraph, filterLinks, computeIslands, findBridges, degrees };

console.log('[Graph] фасад artistGraphService собран: model/topology');

export default { buildGraph, filterLinks, computeIslands, findBridges, degrees };