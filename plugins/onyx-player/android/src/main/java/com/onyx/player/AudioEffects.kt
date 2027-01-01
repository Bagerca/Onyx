package com.onyx.player

import android.media.audiofx.BassBoost
import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import android.media.audiofx.Visualizer
import android.util.Log
import kotlin.math.hypot
import kotlin.math.pow

/**
 * ONYX · Системные аудио-эффекты поверх audio-session ExoPlayer.
 *
 * ОПТИМИЗАЦИЯ: Visualizer работает на 12 кадрах/с и троттлит
 * события до ~14/с — достаточно для плавных полос, но заметно
 * меньше FFT-работы, JSON через мост и пробуждений CPU.
 * Повторный attach с тем же session не пересоздаёт Visualizer.
 *
 * ИЗМЕНЕНО (постоянная громкость, уровень C): LoudnessEnhancer
 * получил ЯВНОЕ управление включением. Прежде он создавался с
 * setTargetGain, но никогда не включался явно и не восстанавливал
 * состояние при перечеплении audio-session — подъём тихих треков
 * мог молча не работать. Теперь:
 * · setLoudness(gainMb) включает эффект при gain > 0 и выключает
 *   при нуле (нулевой усиленный тракт не тратит DSP);
 * · attach() восстанавливает и усиление, и состояние включения
 *   на новой сессии (смена вывода/формата её меняет);
 * · потолок усиления снижен до 1500 mB (+15 dB) — политика JS
 *   ограничивает подъём пиками трека, запас нужен только лимитеру.
 * LoudnessEnhancer имеет встроенный лимитер, поэтому подъём
 * не приводит к жёсткому клиппингу.
 */
class AudioEffects {
    companion object {
        private const val TAG = "OnyxFX"
        const val FFT_BANDS = 16
        private const val CAPTURE_RATE_MHZ = 12000   // 12 кадров/с
        private const val FFT_MIN_INTERVAL_MS = 70L  // ≤14 событий/с в JS
        private const val LOUDNESS_MAX_MB = 1500     // +15 dB
    }

    private var equalizer: Equalizer? = null
    private var bassBoost: BassBoost? = null
    private var loudness: LoudnessEnhancer? = null
    private var visualizer: Visualizer? = null

    private var sessionId = 0
    private var visualizerSession = 0

    var enabled = false
        private set
    var bassStrength: Short = 0
        private set
    var visualizerWanted = false
        private set

    private var levels: ShortArray? = null
    private var loudnessGain = 0
    private var fftEdges: IntArray? = null
    private var lastFftAt = 0L

    var onFft: ((FloatArray) -> Unit)? = null

    val eqAvailable: Boolean get() = equalizer != null

    fun attach(newSessionId: Int) {
        val sameSession = newSessionId == sessionId && sessionId > 0
        releaseExceptVisualizer()

        if (newSessionId <= 0) {
            Log.w(TAG, "audio-session не задан — эффекты ждут первого трека")
            return
        }
        sessionId = newSessionId

        try {
            val eq = Equalizer(0, sessionId)
            val lv = levels
            if (lv != null && lv.size == eq.numberOfBands.toInt()) {
                for (i in lv.indices) eq.setBandLevel(i.toShort(), clampLevel(eq, lv[i]))
            }
            eq.setEnabled(enabled)
            equalizer = eq
            Log.i(TAG, "Equalizer: ${eq.numberOfBands} полос, session=$sessionId")
        } catch (e: Exception) {
            Log.w(TAG, "Equalizer недоступен на этом устройстве", e)
        }

        try {
            bassBoost = BassBoost(0, sessionId).apply {
                setStrength(bassStrength)
                setEnabled(enabled && bassStrength > 0)
            }
        } catch (e: Exception) {
            Log.w(TAG, "BassBoost недоступен", e)
        }

        try {
            loudness = LoudnessEnhancer(sessionId).apply {
                setTargetGain(loudnessGain)
                setEnabled(loudnessGain > 0)
            }
            if (loudnessGain > 0) Log.i(TAG, "LoudnessEnhancer восстановлен: +$loudnessGain mB")
        } catch (e: Exception) {
            Log.w(TAG, "LoudnessEnhancer недоступен", e)
        }

        if (visualizerWanted) {
            if (sameSession && visualizer != null && visualizerSession == sessionId) {
                Log.i(TAG, "Visualizer уже на session=$sessionId — не пересоздаю")
            } else {
                attachVisualizer()
            }
        }
    }

    private fun clampLevel(eq: Equalizer, level: Short): Short {
        val r = eq.bandLevelRange
        return level.coerceIn(r[0], r[1])
    }

    fun applyEnabled(value: Boolean) {
        enabled = value
        try { equalizer?.setEnabled(value) } catch (e: Exception) { Log.w(TAG, "eq enable", e) }
        try { bassBoost?.setEnabled(value && bassStrength > 0) } catch (e: Exception) { Log.w(TAG, "bass enable", e) }
    }

    fun setBand(band: Int, levelMb: Short) {
        val eq = equalizer
        if (eq == null) {
            val arr = levels ?: ShortArray(5)
            if (band in arr.indices) arr[band] = levelMb
            levels = arr
            return
        }
        try {
            eq.setBandLevel(band.toShort(), clampLevel(eq, levelMb))
            levels = ShortArray(eq.numberOfBands.toInt()) { eq.getBandLevel(it.toShort()) }
        } catch (e: Exception) {
            Log.w(TAG, "setBand", e)
        }
    }

    fun applyLevels(arr: ShortArray) {
        levels = arr.copyOf()
        val eq = equalizer ?: return
        try {
            for (i in 0 until minOf(arr.size, eq.numberOfBands.toInt())) {
                eq.setBandLevel(i.toShort(), clampLevel(eq, arr[i]))
            }
        } catch (e: Exception) {
            Log.w(TAG, "applyLevels", e)
        }
    }

    fun setBass(strength: Short) {
        bassStrength = strength.coerceIn(0, 1000)
        try {
            bassBoost?.setStrength(bassStrength)
            bassBoost?.setEnabled(enabled && bassStrength > 0)
        } catch (e: Exception) {
            Log.w(TAG, "setBass", e)
        }
    }

    /** Подъём громкости нормализации: >0 включает эффект, 0 выключает. */
    fun setLoudness(gainMb: Int) {
        val next = gainMb.coerceIn(0, LOUDNESS_MAX_MB)
        val changed = next != loudnessGain
        loudnessGain = next
        try {
            loudness?.setTargetGain(loudnessGain)
            loudness?.setEnabled(loudnessGain > 0)
            if (changed) Log.i(TAG, "Loudness: +$loudnessGain mB (${if (loudnessGain > 0) "on" else "off"})")
        } catch (e: Exception) {
            Log.w(TAG, "setLoudness", e)
        }
    }

    fun setVisualizerEnabled(value: Boolean) {
        if (value == visualizerWanted && (value == (visualizer != null))) return
        visualizerWanted = value
        if (value) {
            if (sessionId > 0) attachVisualizer()
        } else {
            releaseVisualizer()
            Log.i(TAG, "Visualizer выключен — FFT не считается")
        }
    }

    private fun releaseVisualizer() {
        try { visualizer?.enabled = false } catch (_: Exception) {}
        try { visualizer?.release() } catch (_: Exception) {}
        visualizer = null
        visualizerSession = 0
    }

    fun info(): Map<String, Any?> {
        val eq = equalizer
        val bands = ArrayList<Map<String, Any?>>()
        val lv = ArrayList<Int>()
        if (eq != null) {
            try {
                val range = eq.bandLevelRange
                for (i in 0 until eq.numberOfBands.toInt()) {
                    bands.add(
                        mapOf(
                            "centerHz" to eq.getCenterFreq(i.toShort()) / 1000,
                            "minDb" to range[0] / 100.0,
                            "maxDb" to range[1] / 100.0
                        )
                    )
                    lv.add(eq.getBandLevel(i.toShort()).toInt())
                }
            } catch (e: Exception) {
                Log.w(TAG, "info", e)
            }
        } else {
            levels?.forEach { lv.add(it.toInt()) }
        }
        return mapOf(
            "available" to (eq != null),
            "enabled" to enabled,
            "bands" to bands,
            "levels" to lv,
            "bass" to bassStrength.toInt(),
            "bassAvailable" to (bassBoost != null),
            "loudnessAvailable" to (loudness != null),
            "loudness" to loudnessGain,
            "visualizer" to (visualizer != null)
        )
    }

    private fun attachVisualizer() {
        releaseVisualizer()
        try {
            val v = Visualizer(sessionId)
            val range = Visualizer.getCaptureSizeRange()
            v.captureSize = 1024.coerceIn(range[0], range[1])
            fftEdges = buildEdges(v.samplingRate / 1000.0, v.captureSize / 2)
            v.setDataCaptureListener(object : Visualizer.OnDataCaptureListener {
                override fun onWaveFormDataCapture(vis: Visualizer?, data: ByteArray?, rate: Int) {}
                override fun onFftDataCapture(vis: Visualizer?, fft: ByteArray?, rate: Int) {
                    if (fft == null) return
                    val now = System.currentTimeMillis()
                    if (now - lastFftAt < FFT_MIN_INTERVAL_MS) return
                    lastFftAt = now
                    onFft?.invoke(fftToBands(fft))
                }
            }, minOf(Visualizer.getMaxCaptureRate(), CAPTURE_RATE_MHZ), false, true)
            v.enabled = true
            visualizer = v
            visualizerSession = sessionId
            Log.i(TAG, "Visualizer активен (FFT ${v.captureSize}, ${CAPTURE_RATE_MHZ / 1000}/с)")
        } catch (e: Exception) {
            Log.w(TAG, "Visualizer недоступен (RECORD_AUDIO не выдан?)", e)
        }
    }

    private fun buildEdges(sampleRateHz: Double, bins: Int): IntArray {
        val nyquist = sampleRateHz / 2.0
        val binHz = nyquist / bins
        val lo = 40.0
        val hi = minOf(16000.0, nyquist * 0.95)
        val edges = IntArray(FFT_BANDS + 1)
        for (i in 0..FFT_BANDS) {
            val f = lo * (hi / lo).pow(i.toDouble() / FFT_BANDS)
            edges[i] = (f / binHz).toInt().coerceIn(1, bins)
        }
        for (i in 1..FFT_BANDS) {
            if (edges[i] <= edges[i - 1]) edges[i] = minOf(bins, edges[i - 1] + 1)
        }
        return edges
    }

    private fun fftToBands(fft: ByteArray): FloatArray {
        val bins = fft.size / 2
        val edges = fftEdges ?: buildEdges(44100.0, bins)
        val out = FloatArray(FFT_BANDS)
        for (b in 0 until FFT_BANDS) {
            val from = edges[b]
            val to = maxOf(from + 1, edges[b + 1])
            var sum = 0.0
            var n = 0
            for (k in from until minOf(to, bins)) {
                val re = fft[2 * k].toDouble()
                val im = fft[2 * k + 1].toDouble()
                sum += hypot(re, im)
                n++
            }
            val v = if (n > 0) sum / n / 128.0 else 0.0
            out[b] = v.pow(0.75).coerceIn(0.0, 1.0).toFloat()
        }
        return out
    }

    private fun releaseExceptVisualizer() {
        try { equalizer?.release() } catch (_: Exception) {}
        try { bassBoost?.release() } catch (_: Exception) {}
        try { loudness?.release() } catch (_: Exception) {}
        equalizer = null
        bassBoost = null
        loudness = null
    }

    fun release() {
        releaseExceptVisualizer()
        releaseVisualizer()
        sessionId = 0
    }
}