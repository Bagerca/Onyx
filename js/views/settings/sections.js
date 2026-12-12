/* ============================================================
ONYX · Реестр секций настроек. Порядок массива = порядок в UI.
Новая секция (эквалайзер, облако, стриминг) = один файл +
одна запись здесь. Оркестратор про секции ничего не знает.
============================================================ */
// TODO: Future Enhancement — equalizerSection, cloudSection, streamingSection
import * as librarySection from './sections/librarySection.js';
import * as playbackSection from './sections/playbackSection.js';
import * as appearanceSection from './sections/appearanceSection.js';
import * as storageSection from './sections/storageSection.js';
import * as aboutSection from './sections/aboutSection.js';

export const SECTIONS = [
  { id: 'library', create: librarySection.create },
  { id: 'playback', create: playbackSection.create },
  { id: 'appearance', create: appearanceSection.create },
  { id: 'storage', create: storageSection.create },
  { id: 'about', create: aboutSection.create }
];

export default { SECTIONS };