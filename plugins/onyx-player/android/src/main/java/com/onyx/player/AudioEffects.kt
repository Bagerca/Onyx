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
 * Equalizer / BassBoost / LoudnessEnhancer / Visualizer.
 *
 * ExoPlayer пересоздаёт audio-session при смене вывода/формата —
 * эффекты обязаны перечепиться (attach), иначе DSP молча отваливается.
 * Желаемое состояние кэшируется здесь и переживает переподключение.
 * Каждый эффект создаётся независимо: капризы конкретного устройства
 * не роняют остальные.
 */
class AudioEffects {

    companion object {
        private const val TAG = "OnyxFX"
        const val FFT_BANDS = 16
    }

    private var equalizer: Equalizer? = null
    private var bassBoost: BassBoost? = null
    private var loudness: LoudnessEnhancer? = null
    private var visualizer: Visualizer? = null
    private var sessionId = 0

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

    /** Колбэк FFT-полос (16 значений 0..1) — уходит в JS через плагин. */
    var onFft: ((FloatArray) -> Unit)? = null

    val eqAvailable: Boolean get() = equalizer != null

    /** Пересоздание всех эффектов на новой audio-session. */
    fun attach(newSessionId: Int) {
        release()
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
            loudness = LoudnessEnhancer(sessionId).apply { setTargetGain(loudnessGain) }
        } catch (e: Exception) {
            Log.w(TAG, "LoudnessEnhancer недоступен", e)
        }
        if (visualizerWanted) attachVisualizer()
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
            // Эффект ещё не создан (нет трека) — кэшируем желание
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

    // TODO: Future Enhancement — UI-слайдер LoudnessEnhancer (системная замена RMS-нормализации)
    fun setLoudness(gainMb: Int) {
        loudnessGain = gainMb.coerceIn(0, 3000)
        try { loudness?.setTargetGain(loudnessGain) } catch (e: Exception) { Log.w(TAG, "setLoudness", e) }
    }

    fun setVisualizerEnabled(value: Boolean) {
        visualizerWanted = value
        if (value) {
            if (sessionId > 0) attachVisualizer()
        } else {
            try { visualizer?.release() } catch (_: Exception) {}
            visualizer = null
        }
    }

    /** Снимок состояния для JS (событие "eq" / метод getEq). */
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
            "visualizer" to (visualizer != null)
        )
    }

    private fun attachVisualizer() {
        try { visualizer?.release() } catch (_: Exception) {}
        visualizer = null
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
                    if (now - lastFftAt < 40) return // ≤25 событий/с — мост не захлёбывается
                    lastFftAt = now
                    onFft?.invoke(fftToBands(fft))
                }
            }, Visualizer.getMaxCaptureRate(), false, true)
            v.enabled = true
            visualizer = v
            Log.i(TAG, "Visualizer активен (FFT ${v.captureSize})")
        } catch (e: Exception) {
            Log.w(TAG, "Visualizer недоступен (RECORD_AUDIO не выдан?)", e)
        }
    }

    /** Лог-раскладка 40 Гц … 16 кГц в индексы FFT-бинов. */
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

    fun release() {
        try { equalizer?.release() } catch (_: Exception) {}
        try { bassBoost?.release() } catch (_: Exception) {}
        try { loudness?.release() } catch (_: Exception) {}
        try { visualizer?.release() } catch (_: Exception) {}
        equalizer = null
        bassBoost = null
        loudness = null
        visualizer = null
    }
}