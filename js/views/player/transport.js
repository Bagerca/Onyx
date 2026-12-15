// js/views/player/transport.js
/* ============================================================
   ONYX · Транспорт и громкость — v2.
   ВИЗУАЛ: play — акцентный круг, prev/next — круги на подложке,
   shuffle/repeat — ghost-кнопки с точкой-индикатором активности,
   repeat-one — бейдж «1». Иконки меняются только при реальном
   переключении; подписка с селектором, на тик позиции — ноль
   DOM-записей. Press-feedback — transform в CSS.
   ============================================================ */
import store from '../../store.js';
import { icon } from '../../utils/icons.js';
import { t } from '../../utils/strings.js';
import * as cmd from './adapter.js';

const REPEAT_LABEL = { off: 'Повтор выключен', all: 'Повтор очереди', one: 'Повтор трека' };

export function createTransport(refs) {
  let lastPlaying = null, lastMuted = null, lastVol = -1, lastShuffle = null, lastRepeat = null;
  let volRaf = 0, volPending = null;

  function paint() {
    const p = store.get().player;
    const playing = !!p.playing;

    if (playing !== lastPlaying) {
      lastPlaying = playing;
      refs.play.innerHTML = icon(playing ? 'pause' : 'play');
      refs.play.dataset.state = playing ? 'pause' : 'play';
      refs.play.setAttribute('aria-label', playing ? 'Пауза' : 'Воспроизвести');
      refs.root.classList.toggle('is-playing', playing);
      refs.eq.classList.toggle('is-paused', !playing);
    }

    const sh = !!p.shuffle;
    if (sh !== lastShuffle) {
      lastShuffle = sh;
      refs.shuffle.classList.toggle('is-on', sh);
      refs.shuffle.setAttribute('aria-pressed', String(sh));
      refs.shuffle.setAttribute('aria-label', sh ? t('player.shuffle.on') : t('player.shuffle.off'));
    }

    const rep = p.repeat === true ? 'all' : (p.repeat || 'off');
    if (rep !== lastRepeat) {
      lastRepeat = rep;
      const on = rep !== 'off';
      refs.repeat.classList.toggle('is-on', on);
      refs.repeat.setAttribute('aria-pressed', String(on));
      refs.repeat.setAttribute('aria-label', REPEAT_LABEL[rep] || REPEAT_LABEL.off);
      refs.repeatOne.hidden = rep !== 'one';
    }

    const muted = !!p.muted;
    if (muted !== lastMuted) {
      lastMuted = muted;
      refs.mute.innerHTML = icon(muted ? 'mute' : 'volume');
      refs.mute.setAttribute('aria-pressed', String(muted));
    }

    const pct = Math.round((muted ? 0 : (p.volume ?? 0.5)) * 100);
    if (pct !== lastVol) {
      lastVol = pct;
      refs.vol.value = String(pct);
      refs.volWrap.style.setProperty('--pv-v', (pct / 100).toFixed(3));
      refs.volPct.textContent = pct + '%';
    }
  }

  /* - Клики - */
  const onPlay = () => cmd.toggle();
  const onPrev = () => cmd.prev();
  const onNext = () => cmd.next();
  const onShuffle = () => cmd.toggleShuffle();
  const onRepeat = () => cmd.cycleRepeat();
  const onMute = () => cmd.toggleMute();
  refs.play.addEventListener('click', onPlay);
  refs.prev.addEventListener('click', onPrev);
  refs.next.addEventListener('click', onNext);
  refs.shuffle.addEventListener('click', onShuffle);
  refs.repeat.addEventListener('click', onRepeat);
  refs.mute.addEventListener('click', onMute);

  /* Громкость: rAF-троттлинг, чтобы не спамить нативный мост */
  const onVol = () => {
    volPending = Number(refs.vol.value) / 100;
    refs.volWrap.style.setProperty('--pv-v', String(volPending));
    refs.volPct.textContent = Math.round(volPending * 100) + '%';
    if (!volRaf) {
      volRaf = requestAnimationFrame(() => {
        volRaf = 0;
        if (volPending == null) return;
        try { cmd.setVolume(volPending); }
        catch (e) { console.warn('[PlayerScreen] volume', e && e.message); }
        volPending = null;
      });
    }
  };
  refs.vol.addEventListener('input', onVol);

  const un = store.subscribe(['player'], paint,
    s => [s.player.playing, s.player.shuffle, s.player.repeat, s.player.muted, s.player.volume]);
  paint();
  console.log('[PlayerScreen] транспорт v2 инициализирован');

  /* TODO: Future Enhancement — long-press на prev/next = быстрая
     перемотка ±10с с тактильной отдачей (Capacitor Haptics). */
  return {
    destroy() {
      un();
      if (volRaf) cancelAnimationFrame(volRaf);
      refs.play.removeEventListener('click', onPlay);
      refs.prev.removeEventListener('click', onPrev);
      refs.next.removeEventListener('click', onNext);
      refs.shuffle.removeEventListener('click', onShuffle);
      refs.repeat.removeEventListener('click', onRepeat);
      refs.mute.removeEventListener('click', onMute);
      refs.vol.removeEventListener('input', onVol);
    }
  };
}

export default { createTransport };