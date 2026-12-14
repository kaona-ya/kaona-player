package fr.lucasmoreau.kaona.video.android

import android.media.AudioDeviceInfo
import androidx.media3.common.AudioAttributes
import androidx.media3.common.AuxEffectInfo
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.util.Clock
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.analytics.PlayerId
import androidx.media3.exoplayer.audio.AudioCapabilities
import androidx.media3.exoplayer.audio.AudioOffloadSupport
import androidx.media3.exoplayer.audio.AudioSink
import java.nio.ByteBuffer

/**
 * « Envoyer le son tel quel » (par exemple un projecteur, avec une barre de son Atmos branchée par l'ARC).
 * Un projecteur n'annonce souvent à la box que le stéréo : media3 décode alors le Dolby et la barre de son reçoit
 * deux canaux. Allumé, le Dolby Digital et le Dolby Digital Plus partent tels quels, comme si l'écran les annonçait ;
 * rien d'autre (ni TrueHD ni DTS, que l'ARC ne transporte pas). L'Atmos (E-AC-3 JOC) n'est pas dans la liste : media3
 * demanderait alors au matériel combien de canaux il accepte (Api29, souvent 0 derrière un projecteur muet) ; sans
 * lui, le JOC est traité comme de l'E-AC-3 et part intact, Atmos compris.
 *
 * Deux récepteurs sont prêts dès le départ (le son selon l'écran, et le son forcé). [SwitchableAudioSink] répond aux
 * questions de format avec celui qui est voulu à cet instant, et l'adopte au début de chaque flux (configure). Si la
 * sortie refuse le son forcé (AudioTrack qui ne s'ouvre pas), [refused] le coupe ; le lecteur repart avec le son
 * décodé à la même seconde. Rallumer le réglage le redonne à essayer.
 */
@UnstableApi
object SoundPassthrough {
    @Volatile var wanted = false
        private set
    @Volatile var refused = false
    // Posé par le récepteur, sur le fil de lecture, quand la sortie vient de refuser le son forcé ; lu (et remis à
    // faux) par onPlayerError, qui relance alors la lecture avec le son décodé.
    @Volatile private var justRefused = false

    val active: Boolean get() = wanted && !refused

    /** Allume ou éteint ; `true` si le lecteur doit se recharger pour que le son change de chemin. */
    fun set(on: Boolean): Boolean {
        if (wanted == on) return false
        val before = active
        wanted = on
        if (on) refused = false
        return before != active
    }

    fun markRefused() {
        refused = true
        justRefused = true
    }

    fun takeJustRefused(): Boolean {
        val r = justRefused
        justRefused = false
        return r
    }

    val forcedCapabilities: AudioCapabilities by lazy {
        @Suppress("DEPRECATION")
        AudioCapabilities(intArrayOf(C.ENCODING_PCM_16BIT, C.ENCODING_AC3, C.ENCODING_E_AC3), 8)
    }
}

/**
 * Un récepteur qui en tient deux : les réglages (écouteur, attributs, volume…) vont aux deux ; les questions de
 * format, au récepteur voulu à cet instant ; le son, à celui adopté au début du flux.
 */
@UnstableApi
class SwitchableAudioSink(private val auto: AudioSink, private val forced: AudioSink) : AudioSink {
    private var current: AudioSink = wanted()
    private var playing = false
    // Le flux en cours part-il compressé (Dolby) ? Seul un refus de ce son-là coupe le son tel quel.
    @Volatile private var encoded = false
    private val both get() = listOf(auto, forced)

    private fun wanted(): AudioSink = if (SoundPassthrough.active) forced else auto

    // Une erreur du récepteur forcé : la sortie refuse ce son. On le note, puis l'erreur suit son cours.
    private inline fun <T> guarded(block: () -> T): T {
        try {
            return block()
        } catch (e: AudioSink.InitializationException) {
            if (current === forced && encoded) SoundPassthrough.markRefused()
            throw e
        } catch (e: AudioSink.ConfigurationException) {
            if (current === forced && encoded) SoundPassthrough.markRefused()
            throw e
        } catch (e: AudioSink.WriteException) {
            if (current === forced && encoded) SoundPassthrough.markRefused()
            throw e
        }
    }

    override fun setListener(listener: AudioSink.Listener) = both.forEach { it.setListener(listener) }
    override fun setPlayerId(playerId: PlayerId?) = both.forEach { it.setPlayerId(playerId) }
    override fun setClock(clock: Clock) = both.forEach { it.setClock(clock) }
    override fun supportsFormat(format: Format): Boolean = wanted().supportsFormat(format)
    override fun getFormatSupport(format: Format): Int = wanted().getFormatSupport(format)
    override fun getFormatOffloadSupport(format: Format): AudioOffloadSupport = wanted().getFormatOffloadSupport(format)
    override fun getCurrentPositionUs(sourceEnded: Boolean): Long = current.getCurrentPositionUs(sourceEnded)
    override fun configure(inputFormat: Format, specifiedBufferSize: Int, outputChannels: IntArray?) {
        // Au début d'un flux (ou à un changement de format) : le récepteur voulu, l'ancien remis à zéro d'abord.
        val want = wanted()
        if (want !== current) {
            current.reset()
            current = want
            if (playing) current.play()
        }
        encoded = inputFormat.sampleMimeType != null && inputFormat.sampleMimeType != androidx.media3.common.MimeTypes.AUDIO_RAW
        guarded { current.configure(inputFormat, specifiedBufferSize, outputChannels) }
    }
    override fun play() {
        playing = true
        current.play()
    }
    override fun handleDiscontinuity() = current.handleDiscontinuity()
    override fun handleBuffer(buffer: ByteBuffer, presentationTimeUs: Long, encodedAccessUnitCount: Int): Boolean =
        guarded { current.handleBuffer(buffer, presentationTimeUs, encodedAccessUnitCount) }
    override fun playToEndOfStream() = guarded { current.playToEndOfStream() }
    override fun isEnded(): Boolean = current.isEnded()
    override fun hasPendingData(): Boolean = current.hasPendingData()
    override fun setPlaybackParameters(playbackParameters: PlaybackParameters) = both.forEach { it.setPlaybackParameters(playbackParameters) }
    override fun getPlaybackParameters(): PlaybackParameters = current.playbackParameters
    override fun setSkipSilenceEnabled(skipSilenceEnabled: Boolean) = both.forEach { it.setSkipSilenceEnabled(skipSilenceEnabled) }
    override fun getSkipSilenceEnabled(): Boolean = current.skipSilenceEnabled
    override fun setAudioAttributes(audioAttributes: AudioAttributes) = both.forEach { it.setAudioAttributes(audioAttributes) }
    override fun getAudioAttributes(): AudioAttributes? = current.audioAttributes
    override fun setAudioSessionId(audioSessionId: Int) = both.forEach { it.setAudioSessionId(audioSessionId) }
    override fun setAuxEffectInfo(auxEffectInfo: AuxEffectInfo) = both.forEach { it.setAuxEffectInfo(auxEffectInfo) }
    override fun setPreferredDevice(audioDeviceInfo: AudioDeviceInfo?) = both.forEach { it.setPreferredDevice(audioDeviceInfo) }
    override fun setOutputStreamOffsetUs(outputStreamOffsetUs: Long) = current.setOutputStreamOffsetUs(outputStreamOffsetUs)
    override fun getAudioTrackBufferSizeUs(): Long = current.audioTrackBufferSizeUs
    override fun enableTunnelingV21() = both.forEach { it.enableTunnelingV21() }
    override fun disableTunneling() = both.forEach { it.disableTunneling() }
    override fun setOffloadMode(offloadMode: Int) = both.forEach { it.setOffloadMode(offloadMode) }
    override fun setOffloadDelayPadding(delayInFrames: Int, paddingInFrames: Int) = current.setOffloadDelayPadding(delayInFrames, paddingInFrames)
    override fun setVolume(volume: Float) = both.forEach { it.setVolume(volume) }
    override fun pause() {
        playing = false
        current.pause()
    }
    override fun flush() = current.flush()
    override fun reset() {
        playing = false
        both.forEach { it.reset() }
        current = wanted()
    }
    override fun release() = both.forEach { it.release() }
}
