package fr.lucasmoreau.kaona.video.android

import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.ForwardingAudioSink
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.tanh

/**
 * Le mode nuit d'Android (Lucas, 9 nov.) : les explosions adoucies, les dialogues relevés, comme le
 * filtre de mpv sur le PC (acompressor + alimiter). Un compresseur sur le son décodé (PCM 16 bits), lié sur tous
 * les canaux : seuil −26 dB, rapport 6:1, attaque 10 ms, relâche 250 ms, gain +9,5 dB, puis un limiteur doux sous
 * 0 dB. En 5.1 et 7.1, le canal central (les voix) monte de 3 dB et le caisson de basses baisse de 6 dB.
 *
 * Le son envoyé tel quel à la télé ou à l'ampli (Dolby, DTS) ne passe par aucun traitement : mode nuit allumé,
 * le récepteur ([NightModeSink]) refuse le son compressé, que la box décode alors elle-même ; le lecteur se
 * recharge à la même seconde quand on bascule pendant un film ([needsReload]).
 */
@UnstableApi
object NightMode {
    @Volatile var on = false
        private set
    // Le son part-il compressé (Dolby, DTS) vers la télé ou l'ampli en ce moment ?
    @Volatile var passthroughNow = false
    // Le son a-t-il été décodé ici à cause du mode nuit (il repartira tel quel une fois éteint) ?
    @Volatile var decodedForNight = false

    val processor = NightModeProcessor()

    /** Allume ou éteint ; `true` si le lecteur doit se recharger pour que le son change de chemin. */
    fun set(value: Boolean): Boolean {
        if (on == value) return false
        on = value
        processor.enabled = value
        return if (value) passthroughNow else decodedForNight
    }

    fun wrap(sink: AudioSink): AudioSink = NightModeSink(sink)
}

@UnstableApi
class NightModeSink(sink: AudioSink) : ForwardingAudioSink(sink) {
    private fun encoded(format: Format) = format.sampleMimeType != null && format.sampleMimeType != MimeTypes.AUDIO_RAW

    override fun getFormatSupport(format: Format): Int {
        if (NightMode.on && encoded(format)) {
            if (super.getFormatSupport(format) != AudioSink.SINK_FORMAT_UNSUPPORTED) NightMode.decodedForNight = true
            return AudioSink.SINK_FORMAT_UNSUPPORTED
        }
        return super.getFormatSupport(format)
    }

    override fun supportsFormat(format: Format): Boolean = getFormatSupport(format) != AudioSink.SINK_FORMAT_UNSUPPORTED

    override fun configure(inputFormat: Format, specifiedBufferSize: Int, outputChannels: IntArray?) {
        NightMode.passthroughNow = encoded(inputFormat)
        if (NightMode.passthroughNow || !NightMode.on) NightMode.decodedForNight = false
        super.configure(inputFormat, specifiedBufferSize, outputChannels)
    }
}

@UnstableApi
class NightModeProcessor : BaseAudioProcessor() {
    @Volatile var enabled = false

    private var channels = 2
    private var attack = 0f
    private var release = 0f
    private var env = 0f
    private var gains = FloatArray(2) { 1f }
    private var frame = FloatArray(2)

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        // Seul le PCM 16 bits passe ici (le récepteur ramène tout le son décodé à ce format) ; le reste : inactif.
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT || inputAudioFormat.channelCount <= 0) return AudioProcessor.AudioFormat.NOT_SET
        channels = inputAudioFormat.channelCount
        val rate = max(8000, inputAudioFormat.sampleRate).toDouble()
        attack = (1.0 - exp(-1.0 / (0.010 * rate))).toFloat()
        release = (1.0 - exp(-1.0 / (0.250 * rate))).toFloat()
        // 5.1 / 7.1 (FL, FR, FC, LFE, …) : la voix au centre, les basses au caisson.
        gains = FloatArray(channels) { ch -> if (channels >= 6 && ch == 2) CENTER_GAIN else if (channels >= 6 && ch == 3) LFE_GAIN else 1f }
        frame = FloatArray(channels)
        env = 0f
        return inputAudioFormat
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val size = inputBuffer.remaining()
        if (size == 0) return
        val out = replaceOutputBuffer(size)
        if (!enabled) {
            out.put(inputBuffer)
            out.flip()
            return
        }
        inputBuffer.order(ByteOrder.nativeOrder())
        val frames = size / (2 * channels)
        for (f in 0 until frames) {
            var peak = 0f
            for (ch in 0 until channels) {
                val s = inputBuffer.short * gains[ch] / 32768f
                frame[ch] = s
                peak = max(peak, abs(s))
            }
            env += (if (peak > env) attack else release) * (peak - env)
            val k = (if (env > THRESHOLD) (THRESHOLD / env).pow(SLOPE) else 1f) * MAKEUP
            for (ch in 0 until channels) {
                var y = frame[ch] * k
                val a = abs(y)
                if (a > LIMIT) y = (if (y < 0f) -1f else 1f) * (LIMIT + (1f - LIMIT) * tanh((a - LIMIT) / (1f - LIMIT)))
                out.putShort((y * 32767f).toInt().coerceIn(-32768, 32767).toShort())
            }
        }
        // Un reste plus petit qu'une trame (jamais en pratique) : recopié tel quel.
        while (inputBuffer.hasRemaining()) out.put(inputBuffer.get())
        out.flip()
    }

    override fun onFlush() {
        env = 0f
    }

    override fun onReset() {
        env = 0f
    }

    private companion object {
        const val THRESHOLD = 0.05f // −26 dB
        const val SLOPE = 1f - 1f / 6f // rapport 6:1
        const val MAKEUP = 3f // +9,5 dB
        const val LIMIT = 0.9f
        const val CENTER_GAIN = 1.41f // +3 dB
        const val LFE_GAIN = 0.5f // −6 dB
    }
}
