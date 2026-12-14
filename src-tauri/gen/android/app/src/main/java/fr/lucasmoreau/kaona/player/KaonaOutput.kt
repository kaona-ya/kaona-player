package fr.lucasmoreau.kaona.player

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.Timeline
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DecoderReuseEvaluation
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.audio.AudioSink
import org.json.JSONObject

/**
 * What the phone really plays, as the iPhone tells it (KaonaAudio.swift's
 * publishOutput): the song's format as ExoPlayer reads it (codec, bits,
 * rate, kbit/s) and where the sound goes (speaker, wire, USB DAC, Bluetooth)
 * at what rate. The page reads it in window.__kaonaOutputInfo
 * (track-info.js playingOut): the quality pill, « Fichier lu » and « Sortie »
 * in the track's info sheet.
 *
 * ExoPlayer reads the next song ahead (no gap), so each format is kept by
 * the song's address and told once that song is the one playing.
 */
@androidx.annotation.OptIn(markerClass = [UnstableApi::class])
object KaonaOutput {
  private class Read(val codec: String, val bits: Int, val rate: Int, val channels: Int, val kbps: Int)

  private val formats = object : LinkedHashMap<String, Read>() {
    override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Read>?) = size > 8
  }
  private var src = ""
  private var trackId = ""
  private var trackRate = 0 // what the AudioTrack was opened at
  private var trackBits = 0
  private var audio: AudioManager? = null
  private var lastLogged = ""

  /** The song playing now (a load, the next one by itself, a crossfade); "" when stopped. */
  fun song(src: String, trackId: String) {
    this.src = src
    this.trackId = trackId
    publish()
  }

  /** A listener for one ExoPlayer; `sounds`: is it the player heard now (not the one fading out). */
  fun listener(context: Context, sounds: () -> Boolean): AnalyticsListener {
    watchRoute(context)
    return object : AnalyticsListener {
      override fun onAudioInputFormatChanged(eventTime: AnalyticsListener.EventTime, format: Format, decoderReuseEvaluation: DecoderReuseEvaluation?) {
        val id = mediaId(eventTime) ?: return
        formats[id] = read(format)
        if (id == src && sounds()) publish()
      }

      override fun onAudioTrackInitialized(eventTime: AnalyticsListener.EventTime, audioTrackConfig: AudioSink.AudioTrackConfig) {
        if (!sounds()) return
        trackRate = audioTrackConfig.sampleRate
        trackBits = bitsOf(audioTrackConfig.encoding)
        publish()
      }
    }
  }

  private fun mediaId(t: AnalyticsListener.EventTime): String? {
    if (t.timeline.isEmpty || t.windowIndex >= t.timeline.windowCount) return null
    return t.timeline.getWindow(t.windowIndex, Timeline.Window()).mediaItem.mediaId.ifEmpty { null }
  }

  private fun read(f: Format): Read {
    val kbps = if (f.averageBitrate > 0) f.averageBitrate else f.bitrate
    return Read(codecOf(f.sampleMimeType), bitsOf(f.pcmEncoding), f.sampleRate.coerceAtLeast(0), f.channelCount.coerceAtLeast(0), if (kbps > 0) kbps / 1000 else 0)
  }

  private fun codecOf(mime: String?): String = when (mime) {
    MimeTypes.AUDIO_FLAC -> "FLAC"
    MimeTypes.AUDIO_MPEG -> "MP3"
    MimeTypes.AUDIO_AAC -> "AAC"
    MimeTypes.AUDIO_OPUS -> "OPUS"
    MimeTypes.AUDIO_VORBIS -> "OGG"
    MimeTypes.AUDIO_ALAC -> "ALAC"
    MimeTypes.AUDIO_RAW, MimeTypes.AUDIO_WAV -> "WAV"
    null -> ""
    else -> mime.substringAfter('/').uppercase()
  }

  private fun bitsOf(encoding: Int): Int = when (encoding) {
    C.ENCODING_PCM_8BIT -> 8
    C.ENCODING_PCM_16BIT, C.ENCODING_PCM_16BIT_BIG_ENDIAN -> 16
    C.ENCODING_PCM_24BIT, C.ENCODING_PCM_24BIT_BIG_ENDIAN -> 24
    C.ENCODING_PCM_32BIT, C.ENCODING_PCM_32BIT_BIG_ENDIAN, C.ENCODING_PCM_FLOAT -> 32
    else -> 0
  }

  // A headset plugged, a DAC, Bluetooth: the « Sortie » row follows.
  private fun watchRoute(context: Context) {
    if (audio != null) return
    val am = context.applicationContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    audio = am
    am.registerAudioDeviceCallback(object : AudioDeviceCallback() {
      override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) = publish()
      override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) = publish()
    }, null)
  }

  // Where media plays now: Android 13 says it; before, the likeliest one.
  private fun device(am: AudioManager): AudioDeviceInfo? {
    if (android.os.Build.VERSION.SDK_INT >= 33) {
      val attrs = android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_MEDIA).build()
      am.getAudioDevicesForAttributes(attrs).firstOrNull()?.let { a ->
        return am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).firstOrNull { it.type == a.type && it.address == a.address }
          ?: am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).firstOrNull { it.type == a.type }
      }
    }
    val all = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
    return listOf(::isUsb, ::isWired, ::isBluetooth).firstNotNullOfOrNull { k -> all.firstOrNull { k(it.type) } }
      ?: all.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
  }

  private fun isUsb(t: Int) = t == AudioDeviceInfo.TYPE_USB_DEVICE || t == AudioDeviceInfo.TYPE_USB_HEADSET || t == AudioDeviceInfo.TYPE_USB_ACCESSORY
  private fun isWired(t: Int) = t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || t == AudioDeviceInfo.TYPE_WIRED_HEADSET || t == AudioDeviceInfo.TYPE_LINE_ANALOG || t == AudioDeviceInfo.TYPE_LINE_DIGITAL || t == AudioDeviceInfo.TYPE_AUX_LINE
  private fun isBluetooth(t: Int) = t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || t == AudioDeviceInfo.TYPE_BLE_HEADSET || t == AudioDeviceInfo.TYPE_BLE_SPEAKER || t == AudioDeviceInfo.TYPE_BLE_BROADCAST

  private fun routeOf(t: Int) = when {
    isUsb(t) -> "usb"
    isWired(t) -> "wired"
    isBluetooth(t) -> "bluetooth"
    t == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER || t == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "speaker"
    else -> ""
  }

  private fun publish() {
    val web = KaonaMedia.webView ?: return
    val o = JSONObject()
    audio?.let { am ->
      val d = device(am)
      if (d != null) o.put("route", routeOf(d.type)).put("routeName", d.productName?.toString() ?: "")
      // The system's mixer rate (speaker, wire, Bluetooth); a USB DAC's own
      // rate Android does not say, so the AudioTrack's.
      val mixer = am.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE)?.toIntOrNull() ?: 0
      val rate = if (d != null && isUsb(d.type)) trackRate else mixer.takeIf { it > 0 } ?: trackRate
      if (rate > 0) o.put("outRate", rate)
      if (trackBits > 0) o.put("outBits", trackBits)
    }
    val f = formats[src]
    if (f != null && src.isNotEmpty()) {
      o.put("trackId", trackId)
      if (f.codec.isNotEmpty()) o.put("codec", f.codec)
      if (f.bits > 0 && f.codec != "MP3" && f.codec != "AAC" && f.codec != "OPUS" && f.codec != "OGG") o.put("bits", f.bits)
      if (f.rate > 0) o.put("fileRate", f.rate)
      if (f.channels > 0) o.put("channels", f.channels)
      if (f.kbps > 0) o.put("kbps", f.kbps)
    }
    web.post { web.evaluateJavascript("window.__kaonaOutputInfo = $o; window.__kaonaOutputChanged && window.__kaonaOutputChanged()", null) }
    val line = "audio natif : lu ${f?.let { "${it.codec} ${it.bits} bits ${it.rate} Hz ${it.kbps} kbit/s" } ?: "?"}, sortie ${o.optString("routeName").ifEmpty { o.optString("route") }} ${o.optInt("outRate")} Hz"
    if (line != lastLogged) { lastLogged = line; android.util.Log.i("Kaona", line) }
  }
}
