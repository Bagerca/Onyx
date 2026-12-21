// js/components/player/recover.js
/* ============================================================
ONYX · Политика восстановления источника (HTML5).
Выделено из components/player.js (рефакторинг, партия C · шов 2):
фасад держал выбор движка, громкость, транспорт, очередь И
одноразовое восстановление мёртвого blob-URL в одном файле.
Здесь ТОЛЬКО политика восстановления:
· recoverSource(id, src, why) — файл изменился под нами: снимаем
  мёртвый источник, сбрасываем кэш, повторяем загрузку с тем же
  намерением (autoplay/position);
· onHtml5Error / onHtml5Ready — хуки событий <audio>;
· setIntent / clear — фасад пишет намерение и гасит recovering.
ЗАВИСИМОСТИ ИНЪЕКТИРУЮТСЯ (паттерн player/queueOps.js):
· h5 — движок html5 (engine.stop / audio.error); восстановление —
  html5-специфичная политика, нативный движок её не использует;
· cache — urlCache (invalidate);
· playTrack(id, opts) — загрузка/воспроизведение (фасад).
ПОВЕДЕНИЕ 1:1, ДОСЛОВНО (недавние фиксы сохранены):
· AbortError — гонка load()/play(), НЕ устаревший файл: без тоста,
  без recovery, без playing:false;
· recoverSource не лечит id, который уже не currentId (stop() убил
  бы свежий источник, а повторный play вернул бы устаревший трек);
· MEDIA_ERR_ABORTED (code 1) на <audio> игнорируется;
· cooldown 4000 мс перед снятием флага recovering;
· onClear кэша гасит recovering (зовётся фасадом из cache.clear).
Обратных импортов фасада нет — циклов не возникает.
============================================================ */
import store from '../../store.js';
import { toast } from '../modal.js';
import { t } from '../../utils/strings.js';

const P = () => store.get().player;

/**
* @param {Object} deps
* @param {{engine:Object, audio:HTMLAudioElement}} deps.h5
* @param {{invalidate:(id:string)=>number}} deps.cache
* @param {(id:string, opts?:Object)=>Promise} deps.playTrack
*/
export function createRecovery({ h5, cache, playTrack }) {
  const recovering = new Set();        // id → идёт одноразовое восстановление
  let lastIntent = { autoplay: false, position: 0 };

  /** Фасад пишет намерение перед загрузкой (playTrack). */
  function setIntent(intent) { lastIntent = { ...intent }; }

  /** cache.clear() / stopAll гасят незавершённое восстановление. */
  function clear() { recovering.clear(); }

  /**
  * Одноразовое восстановление: файл на диске изменился под нами.
  * true = восстановление запущено, наверх ошибку не отдаём.
  */
  function recoverSource(id, src, why) {
    if (!id || !src || !src.startsWith('blob:')) return false;
    /* AbortError — не устаревание файла, а гонка load()/play(): новый
    трек уже владеет плеером. Лечить тут нечего (фикс шторма из лога). */
    if (why === 'AbortError') return false;
    /* Более свежий вызов playTrack уже сменил currentId — stop() убил бы
    его источник, а повторный play вернул бы устаревший трек. */
    if (P().currentId !== id) return false;
    if (recovering.has(id)) return false;
    const tr = store.findTrack(id);
    if (!tr) return false;
    recovering.add(id);
    console.warn('[Player] источник устарел (' + why + '), пересоздаю blob-URL:', tr.name);
    const intent = { ...lastIntent };
    const position = P().position || intent.position || 0;
    try { h5.engine.stop(); } catch (_) { /* noop */ }
    cache.invalidate(id);
    setTimeout(() => {
      playTrack(id, { autoplay: intent.autoplay, position })
        .catch(e => console.error('[Player] восстановление не удалось:', e))
        .finally(() => { setTimeout(() => recovering.delete(id), 4000); });
    }, 60);
    return true;
  }

  /* ---------- политика событий HTML5 (хуки движка) ---------- */
  function onHtml5Error(src) {
    /* MEDIA_ERR_ABORTED (code 1): загрузку прервал новый load() — это
    гонка переключения треков, а не битый файл. Не тостим и не лечим. */
    const mediaErr = h5.audio && h5.audio.error;
    if (mediaErr && mediaErr.code === 1) {
      console.log('[Player] загрузка прервана новой (MEDIA_ERR_ABORTED) — пропускаю');
      return;
    }
    if (recoverSource(P().currentId, src, 'error event')) return;
    console.error('[Player] ошибка загрузки', src);
    toast(t('player.loadError'), 'error');
    store.setPlayer({ playing: false });
  }

  function onHtml5Ready() {
    const id = P().currentId;
    if (id && recovering.has(id)) {
      recovering.delete(id);
      console.log('[Player] источник восстановлен:', id);
    }
  }

  return { recoverSource, onHtml5Error, onHtml5Ready, setIntent, clear };
}

export default { createRecovery };