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
 * ИЗМЕНЕНО (УРОВЕНЬ D — ГРОМКОСТЬ В ФОНЕ, ГЛАВНЫЙ ФИКС).
 * Прежде громкость и усиление нормализации приезжали ИЗ JS: на каждый
 * трек он слал setVolume/setLoudness. При выключенном экране WebView
 * ЗАМОРОЖЕН, JS не исполняется, а Media3 уходит по окну вперёд сам —
 * новый трек играл с громкостью и усилением ПРЕДЫДУЩЕГО. Тихая запись
 * после громкой могла уйти в почти неслышимость до пробуждения.
 * Теперь громкость каждого элемента доставляется ВМЕСТЕ с очередью:
 * · payload несёт gain (0…1, ослабление) и boost (mB, усиление);
 * · сервис хранит их per-mediaId и применяет САМ в момент перехода
 *   (onMediaItemTransition / setQueue / seekToIndex / updateQueue),
 *   без участия JS — фон, локскрин и гарнитура звучат правильно;
 * · setVolume теперь задаёт ПОЛЬЗОВАТЕЛЬСКУЮ громкость, эффективная
 *   считается как userVolume × gain (mute = 0 остаётся нулём);
 * · setLoudness остался ручным усилением и служит FALLBACK для
 *   элементов без данных (старый JS) — контракт не сломан ни в одну
 *   сторону: новый JS + старый APK шлют произведение и ручное
 *   усиление как раньше, старый JS + новый APK получают gain=1.
 *
 * ПРЕЖНИЕ ИНВАРИАНТЫ СОХРАНЕНЫ ДОСЛОВНО:
 * · updateQueue РЕКОНСИЛИРУЕТ состав И порядок (remove + add + move),
 *   играющий элемент переносится без прерывания;
 * · payload события "position" несёт id (ресинк после фона);
 * · seekPrevious позиционный (кнопка «назад» = предыдущий элемент);
 * · нативный shuffle всегда выключен, repeat только 'one';
 * · onTaskRemoved останавливает воспроизведение и снимает уведомление.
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

    /* ---------- нормализация: данные приходят с очередью ---------- */
    private val loudnessById = HashMap<String, ItemLoudness>()
    private var userVolume = 1f
    private var manualBoostMb = 0
    private var lastApplied = ""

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
            /* КЛЮЧЕВОЕ: громкость нового трека применяется ЗДЕСЬ, а не
               по команде из JS — работает и при замороженном WebView. */
            applyLoudness("track")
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
            applyLoudness("session")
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

    /** Payload события "position": id для ресинка трека после фона. */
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

    /* ---------- нормализация громкости (уровень D) ---------- */

    /**
     * Эффективная громкость текущего элемента.
     * gain — ослабление из анализа (0…1), boost — усиление в mB.
     * Элемент без данных (старый JS) → gain=1 и ручное усиление.
     * Логируем только при реальной смене значений: setVolume зовётся
     * часто во время перетаскивания ползунка.
     */
    private fun applyLoudness(why: String) {
        val p = player ?: return
        val id = p.currentMediaItem?.mediaId ?: ""
        val item = loudnessById[id]
        val gain = item?.gain ?: 1f
        val boost = item?.boostMb ?: manualBoostMb
        val vol = (userVolume * gain).coerceIn(0f, 1f)
        p.volume = vol
        effects.setLoudness(boost)
        val sig = "$id|$gain|$boost|$vol"
        if (sig != lastApplied) {
            lastApplied = sig
            Log.i(TAG, "loudness[$why]: gain=$gain boost=${boost}mB volume=$vol")
        }
    }

    /** Данные очереди заменяются целиком, затем чистятся ушедшие id. */
    private fun replaceLoudness(map: Map<String, ItemLoudness>) {
        loudnessById.putAll(map)
        val p = player ?: return
        val alive = HashSet<String>()
        for (i in 0 until p.mediaItemCount) alive.add(p.getMediaItemAt(i).mediaId)
        val it = loudnessById.keys.iterator()
        while (it.hasNext()) if (!alive.contains(it.next())) it.remove()
    }

    private fun repeatModeOf(mode: String): Int = when (mode) {
        "all" -> Player.REPEAT_MODE_ALL
        "one" -> Player.REPEAT_MODE_ONE
        else -> Player.REPEAT_MODE_OFF
    }

    fun setQueue(
        items: List<MediaItem>,
        loudness: Map<String, ItemLoudness>,
        index: Int,
        positionMs: Long,
        autoplay: Boolean,
        shuffle: Boolean,
        repeat: String
    ) {
        val p = player ?: return
        if (items.isEmpty()) return
        loudnessById.clear()
        loudnessById.putAll(loudness)
        lastApplied = ""
        p.setMediaItems(items, index.coerceIn(0, items.size - 1), positionMs)
        p.shuffleModeEnabled = shuffle
        p.repeatMode = repeatModeOf(repeat)
        p.prepare()
        p.playWhenReady = autoplay
        effects.attach(p.audioSessionId)
        emitEq()
        /* Громкость ДО первого сэмпла: transition может не прийти,
           если стартовый индекс совпал с уже подготовленным. */
        applyLoudness("queue")
        Log.i(TAG, "Окно: ${items.size}, index=$index, autoplay=$autoplay, shuffle=$shuffle, repeat=$repeat")
    }

    /**
     * Мягкая синхронизация списка без перезапуска текущего трека.
     * РЕКОНСИЛЯЦИЯ состава И порядка: remove лишних → add новых на
     * целевой индекс → move существующих на целевой индекс.
     */
    fun updateQueue(items: List<MediaItem>, loudness: Map<String, ItemLoudness>) {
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
        replaceLoudness(loudness)
        /* Уровень текущего трека мог доехать позже анализа — применяем
           сразу, не дожидаясь следующего перехода. */
        applyLoudness("update")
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
        player?.let {
            if (index in 0 until it.mediaItemCount) {
                it.seekTo(index, positionMs)
                applyLoudness("seek")
            }
        }
    }

    fun seekNext() { player?.seekToNextMediaItem() }

    /** Позиционный «назад»: предыдущий элемент, иначе рестарт текущего. */
    fun seekPrevious() {
        val p = player ?: return
        if (p.hasPreviousMediaItem()) p.seekToPreviousMediaItem() else p.seekTo(0)
    }

    /** ПОЛЬЗОВАТЕЛЬСКАЯ громкость; per-item ослабение применится поверх. */
    fun setVolume(v: Float) {
        userVolume = v.coerceIn(0f, 1f)
        applyLoudness("volume")
    }

    /** Ручное усиление: fallback для элементов без данных очереди. */
    fun setLoudness(gainMb: Int) {
        manualBoostMb = gainMb.coerceIn(0, 1500)
        applyLoudness("manual")
    }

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
        loudnessById.clear()
        manualBoostMb = 0
        lastApplied = ""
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
        loudnessById.clear()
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

/**
 * Нормализация одного элемента очереди (приходит из JS вместе с ним).
 * gain — множитель громкости 0…1 (ослабление громких мастеров),
 * boostMb — усиление в миллибелах для тихих (LoudnessEnhancer, mB).
 * Отсутствие записи = нет данных: gain 1, ручное усиление.
 */
data class ItemLoudness(val gain: Float = 1f, val boostMb: Int = 0)