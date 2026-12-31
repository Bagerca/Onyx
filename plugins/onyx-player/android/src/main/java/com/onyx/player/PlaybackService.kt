package com.onyx.player

import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Log
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import java.io.File

/**
 * ONYX · Фоновое воспроизведение: ExoPlayer + MediaSessionService.
 * Шторка/локскрин/кнопки гарнитуры/audio focus/becoming noisy — всё
 * отдаёт Media3. Очередь, shuffle, repeat живут здесь; JS получает
 * события и рисует UI. Плагин общается с сервисом напрямую (один
 * процесс), все обращения к плееру — строго на main looper.
 *
 * Иконка уведомления: DefaultMediaNotificationProvider берёт
 * R.drawable.media3_notification_small_icon; одноимённый ресурс
 * приложения (native-res/drawable/) перекрывает библиотечный при
 * слиянии ресурсов — код для иконки не нужен и не зависит от версии Media3.
 *
 * onTaskRemoved — смахивание приложения из «Недавних» ВСЕГДА
 * останавливает воспроизведение (stopPlayback) и снимает уведомление.
 * Позиция для resume персистится на JS-стороне (components/player.js).
 *
 * ИЗМЕНЕНО (УНИФИКАЦИЯ ПОРЯДКА ВОСПРОИЗВЕДЕНИЯ):
 * 1) updateQueue РЕКОНСИЛИРУЕТ состав И ПОРЯДОК (remove + add + move).
 *    Прежде существующие элементы не переставлялись: нативный список
 *    расходился с авторитетным порядком JS, и seekToIndex/seekNext
 *    попадали не туда или никуда — кнопка «далее» умирала. Обход
 *    лево-направо: префикс [0..target-1] уже финален, найденный
 *    элемент стоит на cur >= target и переезжает на target; играющий
 *    элемент Media3 переносит без прерывания воспроизведения.
 * 2) payload события "position" несёт поле "id" (mediaId текущего
 *    MediaItem) во ВСЕХ трёх эмите — единый positionPayload. Пока
 *    WebView заморожен, Media3 сам идёт по доставленному окну, а
 *    события "track" теряются; JS по несовпадению id восстанавливает
 *    актуальный трек. Контракт методов/событий аддитивный.
 * 3) seekPrevious стал ПОЗИЦИОННЫМ (как кнопка «назад» в UI): всегда
 *    предыдущий элемент списка, а не «рестарт при >3 с». Рестарт —
 *    только когда предыдущего элемента нет.
 * Порядок и shuffle задаёт JS: нативный shuffleMode приходит false,
 * repeat — только 'one' (циклический список кодирует repeat=all).
 */
class PlaybackService : MediaSessionService() {

    companion object {
        private const val TAG = "OnyxService"

        @Volatile
        var instance: PlaybackService? = null

        fun mediaItem(id: String, uri: String, title: String, artist: String, album: String): MediaItem {
            val parsed = if (uri.startsWith("/")) Uri.fromFile(File(uri)) else Uri.parse(uri)
            return MediaItem.Builder()
                .setMediaId(id)
                .setUri(parsed)
                .setMediaMetadata(
                    MediaMetadata.Builder()
                        .setTitle(title)
                        .setArtist(artist)
                        .setAlbumTitle(album)
                        .build()
                )
                .build()
        }
    }

    private var player: ExoPlayer? = null
    private var session: MediaSession? = null
    val effects = AudioEffects()

    /** Мост событий в плагин (устанавливается плагином). */
    var eventSink: ((String, Map<String, Any?>) -> Unit)? = null

    private val handler = Handler(Looper.getMainLooper())
    private var artworkFile: File? = null

    private val tick = object : Runnable {
        override fun run() {
            val p = player ?: return
            emit("position", positionPayload(p))
            handler.postDelayed(this, 500)
        }
    }

    private val listener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            emit("state", mapOf("playing" to isPlaying))
            handler.removeCallbacks(tick)
            if (isPlaying) handler.post(tick)
            else player?.let { emit("position", positionPayload(it)) }
        }

        override fun onMediaItemTransition(item: MediaItem?, reason: Int) {
            val p = player ?: return
            Log.i(TAG, "track → ${item?.mediaId} (index=${p.currentMediaItemIndex}, reason=$reason)")
            emit(
                "track", mapOf(
                    "id" to (item?.mediaId ?: ""),
                    "index" to p.currentMediaItemIndex,
                    "position" to p.currentPosition / 1000.0,
                    "duration" to durationSec(p)
                )
            )
        }

        override fun onPlaybackStateChanged(state: Int) {
            if (state == Player.STATE_ENDED) {
                handler.removeCallbacks(tick)
                emit("ended", mapOf())
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            Log.e(TAG, "Ошибка воспроизведения: ${error.errorCodeName}", error)
            emit("error", mapOf("message" to (error.errorCodeName + ": " + (error.message ?: ""))))
        }

        override fun onAudioSessionIdChanged(audioSessionId: Int) {
            // Критично: смена вывода/формата меняет audio-session.
            // Без перечепления эффекты (EQ/бас/спектр) молча умирают.
            Log.i(TAG, "audio-session → $audioSessionId, перечепляю эффекты")
            effects.attach(audioSessionId)
            emit("eq", effects.info())
        }

        override fun onPositionDiscontinuity(
            oldPosition: Player.PositionInfo,
            newPosition: Player.PositionInfo,
            reason: Int
        ) {
            player?.let { emit("position", positionPayload(it)) }
        }
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
        val p = ExoPlayer.Builder(this)
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(C.USAGE_MEDIA)
                    .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                    .build(),
                true // audio focus: звонки/навигация приглушают музыку сами
            )
            .setHandleAudioBecomingNoisy(true) // выдернули наушники → пауза
            .setWakeMode(C.WAKE_MODE_LOCAL)
            .build()
        p.addListener(listener)
        player = p
        effects.onFft = { bands -> emit("fft", mapOf("bands" to bands.toList())) }
        session = MediaSession.Builder(this, p).setId("onyx").build().also { addSession(it) }
        Log.i(TAG, "PlaybackService создан (Media3)")
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    private fun durationSec(p: ExoPlayer): Double {
        val d = p.duration
        return if (d == C.TIME_UNSET || d < 0) 0.0 else d / 1000.0
    }

    /**
     * Payload события "position": id добавлен АДДИТИВНО для ресинка
     * трека после фона. Единый источник для тика, паузы и discontinuity.
     */
    private fun positionPayload(p: ExoPlayer): Map<String, Any?> = mapOf(
        "id" to (p.currentMediaItem?.mediaId ?: ""),
        "position" to p.currentPosition / 1000.0,
        "duration" to durationSec(p)
    )

    private fun emit(name: String, data: Map<String, Any?>) {
        try {
            eventSink?.invoke(name, data)
        } catch (e: Exception) {
            Log.w(TAG, "emit $name", e)
        }
    }

    fun emitEq() = emit("eq", effects.info())

    private fun repeatModeOf(mode: String): Int = when (mode) {
        "all" -> Player.REPEAT_MODE_ALL
        "one" -> Player.REPEAT_MODE_ONE
        else -> Player.REPEAT_MODE_OFF
    }

    fun setQueue(items: List<MediaItem>, index: Int, positionMs: Long, autoplay: Boolean, shuffle: Boolean, repeat: String) {
        val p = player ?: return
        if (items.isEmpty()) return
        p.setMediaItems(items, index.coerceIn(0, items.size - 1), positionMs)
        p.shuffleModeEnabled = shuffle
        p.repeatMode = repeatModeOf(repeat)
        p.prepare()
        p.playWhenReady = autoplay
        effects.attach(p.audioSessionId)
        emitEq()
        Log.i(TAG, "Окно: ${items.size}, index=$index, autoplay=$autoplay, shuffle=$shuffle, repeat=$repeat")
    }

    /**
     * Мягкая синхронизация списка без перезапуска текущего трека.
     * РЕКОНСИЛЯЦИЯ состава И порядка: remove лишних → add новых на
     * целевой индекс → move существующих на целевой индекс.
     */
    fun updateQueue(items: List<MediaItem>) {
        val p = player ?: return
        if (items.isEmpty()) return
        val want = items.map { it.mediaId }.toSet()
        var removed = 0
        var i = p.mediaItemCount - 1
        while (i >= 0) {
            if (!want.contains(p.getMediaItemAt(i).mediaId)) {
                p.removeMediaItem(i)
                removed++
            }
            i--
        }
        var added = 0
        var moved = 0
        items.forEachIndexed { target, item ->
            var cur = -1
            for (j in target until p.mediaItemCount) {
                if (p.getMediaItemAt(j).mediaId == item.mediaId) { cur = j; break }
            }
            if (cur < 0) {
                for (j in 0 until minOf(target, p.mediaItemCount)) {
                    if (p.getMediaItemAt(j).mediaId == item.mediaId) { cur = j; break }
                }
            }
            if (cur < 0) {
                p.addMediaItem(target.coerceAtMost(p.mediaItemCount), item)
                added++
            } else if (cur != target) {
                p.moveMediaItem(cur, target.coerceIn(0, p.mediaItemCount - 1))
                moved++
            }
        }
        if (removed + added + moved > 0) {
            Log.i(TAG, "updateQueue: -$removed +$added ⇄$moved → ${p.mediaItemCount} (index=${p.currentMediaItemIndex})")
        }
    }

    fun play() {
        player?.let {
            if (it.playbackState == Player.STATE_ENDED) it.seekTo(it.currentMediaItemIndex, 0)
            it.playWhenReady = true
        }
    }

    fun pause() { player?.playWhenReady = false }

    fun seekTo(seconds: Double) { player?.seekTo((seconds * 1000).toLong().coerceAtLeast(0)) }

    fun seekToIndex(index: Int, positionMs: Long) {
        player?.let { if (index in 0 until it.mediaItemCount) it.seekTo(index, positionMs) }
    }

    fun seekNext() { player?.seekToNextMediaItem() }

    /** Позиционный «назад»: предыдущий элемент, иначе рестарт текущего. */
    fun seekPrevious() {
        val p = player ?: return
        if (p.hasPreviousMediaItem()) p.seekToPreviousMediaItem() else p.seekTo(0)
    }

    fun setVolume(v: Float) { player?.volume = v.coerceIn(0f, 1f) }

    fun setShuffle(on: Boolean) { player?.shuffleModeEnabled = on }

    fun setRepeat(mode: String) { player?.repeatMode = repeatModeOf(mode) }

    /** Обложка в уведомление: base64 → файл кэша → replaceMediaItem (без рестарта). */
    fun updateArtwork(base64: String) {
        try {
            val bytes = Base64.decode(base64, Base64.DEFAULT)
            val f = File(cacheDir, "onyx-art-${System.currentTimeMillis()}.jpg")
            f.writeBytes(bytes)
            artworkFile?.delete()
            artworkFile = f
            val p = player ?: return
            val idx = p.currentMediaItemIndex
            if (idx !in 0 until p.mediaItemCount) return
            val cur = p.getMediaItemAt(idx)
            val meta = cur.mediaMetadata.buildUpon().setArtworkUri(Uri.fromFile(f)).build()
            p.replaceMediaItem(idx, cur.buildUpon().setMediaMetadata(meta).build())
            Log.i(TAG, "Обложка уведомления обновлена (${bytes.size} Б)")
        } catch (e: Exception) {
            Log.w(TAG, "updateArtwork", e)
        }
    }

    fun stopPlayback() {
        player?.let {
            it.playWhenReady = false
            it.stop()
            it.clearMediaItems()
        }
        handler.removeCallbacks(tick)
        effects.release()
        emit("state", mapOf("playing" to false))
        stopSelf()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Смахивание из «Недавних»: останавливаем воспроизведение,
        // освобождаем эффекты и снимаем уведомление независимо от
        // состояния плеера. Позиция для resume уже сохранена в JS.
        Log.i(TAG, "Task removed — останавливаю воспроизведение и сервис")
        stopPlayback()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        instance = null
        eventSink = null
        effects.release()
        session?.release()
        session = null
        player?.removeListener(listener)
        player?.release()
        player = null
        artworkFile?.delete()
        artworkFile = null
        Log.i(TAG, "PlaybackService уничтожен")
        super.onDestroy()
    }
}