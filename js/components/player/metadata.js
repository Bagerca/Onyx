// js/components/player/metadata.js
/* ============================================================
ONYX · Публикация метаданных играющего трека.
Вынесено из components/player.js (publishTrack), поведение 1:1:
· обложка через tagService.ensureCover → navigator.mediaSession
  (браузер) и base64-artwork в нативное уведомление Media3;
· при отказе обложки метаданные всё равно публикуются (без арта);
· кодирование в dataURL только для нативного движка.
Движок берётся через getEngine() в момент публикации.
============================================================ */
import tagService from '../../services/tagService.js';
import mediaSession from '../../services/mediaSessionService.js';
import { blobToDataURL } from '../../utils/helpers.js';

export function createMetadata({ getEngine }) {
  function publish(track) {
    tagService.ensureCover(track)
      .then(async url => {
        mediaSession.setTrack(track, url || '');
        const engine = getEngine();
        if (engine && engine.queueMode && url) {
          try {
            const blob = await (await fetch(url)).blob();
            const dataUrl = await blobToDataURL(blob);
            engine.setArtwork(dataUrl.split(',')[1] || '');
          } catch (e) { console.warn('[Player] artwork encode', e && e.message); }
        }
      })
      .catch(() => mediaSession.setTrack(track, ''));
  }

  return { publish };
}

export default { createMetadata };