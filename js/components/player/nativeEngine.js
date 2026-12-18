// js/components/player/nativeEngine.js
/* ============================================================
ONYX · Нативный движок OnyxPlayer (Media3/ExoPlayer).
Дословный перенос makeOnyx() из components/player.js.
Контракт движка прежний: name/queueMode/setQueue/seekToIndex/
updateQueue/play/pause/seek/volume/next/prev/setShuffle/setRepeat/
setArtwork/setVisualizer/stop/markVisualizerAsked.
Хуки фасада:
· onTrack(e)          — Store + подготовка + публикация метаданных;
· onPlayRequested()   — синк спектра после запроса уведомлений.
События state/position/ended/error/fft обслуживаются здесь же
(чистые записи в Store / visualizer / тост) — как в прежнем коде.
vizAsked/markVisualizerAsked сохранены как есть (вызываются
оркестратором из syncVisualizer).
============================================================ */
import store from '../../store.js';
import visualizer from '../../services/visualizerService.js';
import { capPlugin } from '../../utils/helpers.js';
import { toast } from '../modal.js';
import { t } from '../../utils/strings.js';

const P = () => store.get().player;

/**
 * @param {{onTrack?:Function, onPlayRequested?:Function}} hooks
 * @returns {Object|null} null — плагин недоступен (fallback на HTML5)
 */
export function createNativeEngine({ onTrack = () => {}, onPlayRequested = () => {} } = {}) {
  const OP = capPlugin('OnyxPlayer');
  if (!OP || typeof OP.setQueue !== 'function') return null;

  let notifAsked = false, vizAsked = false;
  const bind = (ev, fn) => { try { OP.addListener(ev, fn); } catch (e) { console.warn('[Player] listener ' + ev, e); } };

  bind('track', e => {
    try { onTrack(e); } catch (err) { console.error('[Player] onTrack', err); }
  });
  bind('state', e => store.setPlayer({ playing: !!e.playing }));
  bind('position', e => store.setPosition(e.position || 0, e.duration || 0));
  bind('ended', () => { store.setPlayer({ playing: false }); console.log('[Player] очередь завершена (native)'); });
  bind('error', e => {
    console.error('[Player] native error', e && e.message);
    toast(t('player.loadError'), 'error');
    store.setPlayer({ playing: false });
  });
  bind('fft', e => { if (e && e.bands) visualizer.pushNativeBands(e.bands); });

  return {
    name: 'onyx',
    queueMode: true,
    async setQueue(tracks, index, position, autoplay) {
      await OP.setQueue({ tracks, index, position: position || 0, autoplay: !!autoplay, shuffle: P().shuffle, repeat: P().repeat });
    },
    async seekToIndex(index, position) { await OP.seekToIndex({ index, position: position || 0 }); },
    async updateQueue(tracks) { try { await OP.updateQueue({ tracks }); } catch (e) { console.warn('[Player] updateQueue', e && e.message); } },
    async play() {
      if (!notifAsked) {
        notifAsked = true;
        OP.requestNotifications().catch(() => {}).then(() => {
          try { onPlayRequested(); } catch (e) { console.warn('[Player] onPlayRequested', e && e.message); }
        });
      }
      await OP.play();
    },
    async pause() { await OP.pause(); },
    async seek(sec) { await OP.seekTo({ position: sec }); },
    async volume(v) { try { await OP.setVolume({ volume: v }); } catch (_) { /* noop */ } },
    async next() { await OP.seekNext(); },
    async prev() { await OP.seekPrevious(); },
    async setShuffle(on) { try { await OP.setShuffle({ enabled: !!on }); } catch (_) { /* noop */ } },
    async setRepeat(mode) { try { await OP.setRepeat({ mode }); } catch (_) { /* noop */ } },
    async setArtwork(b64) { try { await OP.setArtwork({ base64: b64 }); } catch (e) { console.warn('[Player] artwork', e && e.message); } },
    async setVisualizer(on) { try { await OP.setVisualizer({ enabled: !!on }); } catch (_) { /* noop */ } },
    async stop() { try { await OP.stop(); } catch (_) { /* noop */ } },
    markVisualizerAsked() { vizAsked = true; }
  };
}

export default { createNativeEngine };