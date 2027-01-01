package com.onyx.player

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import org.json.JSONArray
import org.json.JSONObject

/**
 * ONYX · Capacitor-мост к PlaybackService.
 * Контракт фиксированный: методы — команды, события — состояние.
 * Все обращения к ExoPlayer маршалируются на main looper; сервис
 * стартует ДО posted-блока, поэтому onCreate гарантированно раньше
 * команды.
 *
 * ИЗМЕНЕНО (УРОВЕНЬ D): parseQueue читает из каждого элемента
 * АДДИТИВНЫЕ поля нормализации — gain (0…1) и boost (mB) — и отдаёт
 * их сервису вместе со списком MediaItem. Сервис применяет их сам в
 * момент перехода, поэтому фоновый автопереход при замороженном
 * WebView звучит с правильной громкостью. Старый JS без этих полей
 * даёт gain=1/boost=0 — поведение ровно прежнего APK.
 * setVolume теперь означает ПОЛЬЗОВАТЕЛЬСКУЮ громкость (сервис
 * домножает её на gain элемента); setLoudness остался ручным
 * усилением-fallback. Ни один метод/событие не удалены.
 */
@CapacitorPlugin(
    name = "OnyxPlayer",
    permissions = [
        Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "recordAudio"),
        Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications")
    ]
)
class OnyxPlayerPlugin : Plugin() {
    companion object {
        private const val TAG = "OnyxPlugin"
        private const val BOOST_MAX_MB = 1500
    }

    private val main = Handler(Looper.getMainLooper())

    override fun load() {
        PlaybackService.instance?.eventSink = this::emit
        Log.i(TAG, "OnyxPlayer загружен")
    }

    override fun handleOnDestroy() {
        PlaybackService.instance?.eventSink = null
    }

    /* ---------- Сериализация событий ---------- */
    private fun toJs(v: Any?): Any = when (v) {
        null -> JSONObject.NULL
        is Map<*, *> -> JSObject().also { o -> v.forEach { (k, value) -> o.put(k.toString(), toJs(value)) } }
        is List<*> -> JSONArray().also { a -> v.forEach { a.put(toJs(it)) } }
        else -> v
    }

    private fun emit(name: String, data: Map<String, Any?>) {
        main.post {
            try {
                val obj = JSObject()
                data.forEach { (k, v) -> obj.put(k, toJs(v)) }
                notifyListeners(name, obj)
            } catch (e: Exception) {
                Log.w(TAG, "emit $name", e)
            }
        }
    }

    /* ---------- Доступ к сервису ---------- */
    private fun ensureService(foreground: Boolean) {
        if (PlaybackService.instance != null) return
        val intent = Intent(context, PlaybackService::class.java)
        try {
            if (foreground && Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent)
            else context.startService(intent)
        } catch (e: Exception) {
            Log.e(TAG, "Не удалось запустить PlaybackService", e)
        }
    }

    private fun withService(call: PluginCall, foreground: Boolean = false, block: (PlaybackService, PluginCall) -> Unit) {
        ensureService(foreground)
        main.post {
            val svc = PlaybackService.instance
            if (svc == null) {
                call.reject("PlaybackService не запущен")
                return@post
            }
            svc.eventSink = this::emit
            try {
                block(svc, call)
            } catch (e: Exception) {
                Log.e(TAG, call.methodName + ": " + e.message, e)
                call.reject(e.message ?: "native error")
            }
        }
    }

    /**
     * Список MediaItem + карта нормализации по mediaId.
     * gain/boost АДДИТИВНЫ: их отсутствие = нет данных (1 / 0).
     */
    private fun parseQueue(call: PluginCall): Pair<List<androidx.media3.common.MediaItem>, Map<String, ItemLoudness>> {
        val arr = call.getArray("tracks") ?: JSArray()
        val items = ArrayList<androidx.media3.common.MediaItem>()
        val loudness = HashMap<String, ItemLoudness>()
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            val uri = o.optString("uri", "")
            if (uri.isEmpty()) continue
            val id = o.optString("id", "t$i")
            items.add(
                PlaybackService.mediaItem(
                    id, uri,
                    o.optString("title", ""), o.optString("artist", ""), o.optString("album", "")
                )
            )
            if (o.has("gain") || o.has("boost")) {
                val gain = (o.optDouble("gain", 1.0)).toFloat().coerceIn(0f, 1f)
                val boost = o.optInt("boost", 0).coerceIn(0, BOOST_MAX_MB)
                loudness[id] = ItemLoudness(gain, boost)
            }
        }
        return items to loudness
    }

    /* ---------- Транспорт ---------- */
    @PluginMethod
    fun ping(call: PluginCall) {
        call.resolve(JSObject().put("pong", true).put("service", PlaybackService.instance != null))
    }

    @PluginMethod
    fun setQueue(call: PluginCall) {
        val (items, loudness) = parseQueue(call)
        if (items.isEmpty()) {
            call.reject("Пустая очередь")
            return
        }
        val index = call.getInt("index", 0) ?: 0
        val position = call.getDouble("position", 0.0) ?: 0.0
        val autoplay = call.getBoolean("autoplay", true) ?: true
        val shuffle = call.getBoolean("shuffle", false) ?: false
        val repeat = call.getString("repeat", "off") ?: "off"
        withService(call, foreground = autoplay) { svc, c ->
            svc.setQueue(items, loudness, index, (position * 1000).toLong(), autoplay, shuffle, repeat)
            c.resolve()
        }
    }

    @PluginMethod
    fun updateQueue(call: PluginCall) {
        val (items, loudness) = parseQueue(call)
        withService(call) { svc, c ->
            svc.updateQueue(items, loudness)
            c.resolve()
        }
    }

    @PluginMethod
    fun play(call: PluginCall) {
        withService(call, foreground = true) { svc, c ->
            svc.play()
            c.resolve()
        }
    }

    @PluginMethod
    fun pause(call: PluginCall) {
        withService(call) { svc, c -> svc.pause(); c.resolve() }
    }

    @PluginMethod
    fun seekTo(call: PluginCall) {
        val position = call.getDouble("position", 0.0) ?: 0.0
        withService(call) { svc, c -> svc.seekTo(position); c.resolve() }
    }

    @PluginMethod
    fun seekToIndex(call: PluginCall) {
        val index = call.getInt("index", 0) ?: 0
        val position = call.getDouble("position", 0.0) ?: 0.0
        withService(call) { svc, c -> svc.seekToIndex(index, (position * 1000).toLong()); c.resolve() }
    }

    @PluginMethod
    fun seekNext(call: PluginCall) {
        withService(call) { svc, c -> svc.seekNext(); c.resolve() }
    }

    @PluginMethod
    fun seekPrevious(call: PluginCall) {
        withService(call) { svc, c -> svc.seekPrevious(); c.resolve() }
    }

    /** Пользовательская громкость: сервис домножит её на gain элемента. */
    @PluginMethod
    fun setVolume(call: PluginCall) {
        val volume = (call.getDouble("volume", 1.0) ?: 1.0).toFloat()
        withService(call) { svc, c -> svc.setVolume(volume); c.resolve() }
    }

    @PluginMethod
    fun setShuffle(call: PluginCall) {
        val enabled = call.getBoolean("enabled", false) ?: false
        withService(call) { svc, c -> svc.setShuffle(enabled); c.resolve() }
    }

    @PluginMethod
    fun setRepeat(call: PluginCall) {
        val mode = call.getString("repeat", "off") ?: "off"
        withService(call) { svc, c -> svc.setRepeat(mode); c.resolve() }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        withService(call) { svc, c -> svc.stopPlayback(); c.resolve() }
    }

    @PluginMethod
    fun setArtwork(call: PluginCall) {
        val base64 = call.getString("base64", "") ?: ""
        if (base64.isEmpty()) { call.resolve(); return }
        withService(call) { svc, c -> svc.updateArtwork(base64); c.resolve() }
    }

    /* ---------- Эквалайзер и эффекты ---------- */
    @PluginMethod
    fun getEq(call: PluginCall) {
        withService(call) { svc, c ->
            val obj = JSObject()
            svc.effects.info().forEach { (k, v) -> obj.put(k, toJs(v)) }
            c.resolve(obj)
        }
    }

    @PluginMethod
    fun setEqEnabled(call: PluginCall) {
        val enabled = call.getBoolean("enabled", false) ?: false
        withService(call) { svc, c -> svc.effects.applyEnabled(enabled); c.resolve() }
    }

    @PluginMethod
    fun setEqBand(call: PluginCall) {
        val band = call.getInt("band", 0) ?: 0
        val level = call.getInt("level", 0) ?: 0
        withService(call) { svc, c -> svc.effects.setBand(band, level.toShort()); c.resolve() }
    }

    @PluginMethod
    fun setEqLevels(call: PluginCall) {
        val arr = call.getArray("levels") ?: JSArray()
        val levels = ShortArray(arr.length()) { arr.getInt(it).toShort() }
        withService(call) { svc, c -> svc.effects.applyLevels(levels); c.resolve() }
    }

    @PluginMethod
    fun setBass(call: PluginCall) {
        val strength = call.getInt("strength", 0) ?: 0
        withService(call) { svc, c -> svc.effects.setBass(strength.toShort()); c.resolve() }
    }

    /** Ручное усиление (fallback для элементов без данных очереди). */
    @PluginMethod
    fun setLoudness(call: PluginCall) {
        val gain = call.getInt("gain", 0) ?: 0
        withService(call) { svc, c -> svc.setLoudness(gain); c.resolve() }
    }

    /* ---------- Спектр (Visualizer, нужен RECORD_AUDIO) ---------- */
    @PluginMethod
    fun setVisualizer(call: PluginCall) {
        val enable = call.getBoolean("enabled", false) ?: false
        if (enable && getPermissionState("recordAudio") != PermissionState.GRANTED) {
            requestPermissionForAlias("recordAudio", call, "visualizerPerm")
            return
        }
        applyVisualizer(call, enable)
    }

    @PermissionCallback
    private fun visualizerPerm(call: PluginCall) {
        applyVisualizer(call, call.getBoolean("enabled", false) ?: false)
    }

    private fun applyVisualizer(call: PluginCall, enable: Boolean) {
        val granted = getPermissionState("recordAudio") == PermissionState.GRANTED
        val effective = enable && granted
        withService(call) { svc, c ->
            svc.effects.setVisualizerEnabled(effective)
            Log.i(TAG, "Visualizer: enabled=$effective, granted=$granted")
            c.resolve(JSObject().put("enabled", effective).put("granted", granted))
        }
    }

    /* ---------- Уведомления (Android 13+) ---------- */
    @PluginMethod
    fun requestNotifications(call: PluginCall) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) {
            call.resolve(JSObject().put("granted", true))
            return
        }
        requestPermissionForAlias("notifications", call, "notifPerm")
    }

    @PermissionCallback
    private fun notifPerm(call: PluginCall) {
        val granted = getPermissionState("notifications") == PermissionState.GRANTED
        Log.i(TAG, "POST_NOTIFICATIONS: $granted")
        call.resolve(JSObject().put("granted", granted))
    }
}