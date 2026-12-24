// js/views/settings/sections.js
/* ============================================================
ONYX · Реестр секций настроек. Порядок массива = порядок в UI.
Новая секция (облако, стриминг) = один файл + одна запись здесь.
Оркестратор про секции ничего не знает.
ИЗМЕНЕНО: добавлена секция «Иконки» (инспектор реестра иконок).
ИЗМЕНЕНО: добавлена секция «Острова связей» (карта коллабораций
с аватарами, #/graph) — сразу после «Библиотеки»: это обзор её данных.
============================================================ */
// TODO: Future Enhancement — cloudSection, streamingSection
import * as librarySection from './sections/librarySection.js';
import * as graphSection from './sections/graphSection.js';
import * as playbackSection from './sections/playbackSection.js';
import * as equalizerSection from './sections/equalizerSection.js';
import * as appearanceSection from './sections/appearanceSection.js';
import * as iconsSection from './sections/iconsSection.js';
import * as storageSection from './sections/storageSection.js';
import * as aboutSection from './sections/aboutSection.js';

export const SECTIONS = [
{ id: 'library', create: librarySection.create },
{ id: 'graph', create: graphSection.create },
{ id: 'playback', create: playbackSection.create },
{ id: 'equalizer', create: equalizerSection.create },
{ id: 'appearance', create: appearanceSection.create },
{ id: 'icons', create: iconsSection.create },
{ id: 'storage', create: storageSection.create },
{ id: 'about', create: aboutSection.create }
];

export default { SECTIONS };