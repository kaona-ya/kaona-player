package fr.lucasmoreau.kaona.player

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.sqrt

/**
 * The now playing visualizer's levels, as KaonaMeter on the iPhone: while the
 * screen is open with « Liquide » (the page's `meter` command), the last stage
 * of each player's sink (Probe, KaonaFx.Chain) measures what goes out, and the
 * page gets the bass and the whole level, 0 to 1, thirty times a second:
 * window.__kaonaLevel(bass, level). Nothing reaches it during a Cast (no sound
 * here): the page then breathes on its own.
 */
object KaonaMeter {
  @Volatile var on = false
    private set

  private val main = Handler(Looper.getMainLooper())
  private val lock = Any()
  // The loudest buffer since the last tick: two players during a crossfade.
  private var level = 0f
  private var bass = 0f
  private var fed = false // a buffer since the last tick
  private var at = 0L

  private val tick = object : Runnable {
    override fun run() {
      if (!on) return
      send()
      main.postDelayed(this, 33)
    }
  }

  fun set(on: Boolean) {
    this.on = on
    main.removeCallbacks(tick)
    if (on) main.post(tick)
  }

  /** From the audio thread: a buffer's RMS, whole and bass. */
  fun feed(level: Float, bass: Float) {
    synchronized(lock) {
      if (!fed) { this.level = 0f; this.bass = 0f; fed = true }
      this.level = max(this.level, level)
      this.bass = max(this.bass, bass)
      at = SystemClock.uptimeMillis()
    }
  }

  private fun send() {
    val l: Float
    val b: Float
    synchronized(lock) {
      if (SystemClock.uptimeMillis() - at > 300) return
      // No buffer since the last tick (the sink writes in bursts): the
      // last levels again rather than a drop to silence.
      l = level; b = bass
      fed = false
    }
    // dB to 0...1: -60 dB is silence, -10 dB (bass) or -6 dB (all) is full.
    fun norm(v: Float, top: Float): Float {
      val db = 20 * log10(max(v, 1e-6f))
      return ((db + 60) / (60 + top)).coerceIn(0f, 1f)
    }
    val js = String.format(java.util.Locale.ROOT, "window.__kaonaLevel&&window.__kaonaLevel(%.3f,%.3f)", norm(b, -10f), norm(l, -6f))
    KaonaMedia.webView?.evaluateJavascript(js, null)
  }

  /**
   * The last stage of the sink: the sound goes through untouched, measured
   * only while the meter is on (first channel, a one-pole low-pass near
   * 150 Hz for the bass, as on the iPhone).
   */
  class Probe : BaseAudioProcessor() {
    private var low = 0f

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
      val enc = inputAudioFormat.encoding
      if (enc != C.ENCODING_PCM_16BIT && enc != C.ENCODING_PCM_FLOAT) return AudioProcessor.AudioFormat.NOT_SET
      return inputAudioFormat
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
      val size = inputBuffer.remaining()
      if (size == 0) return
      if (on) measure(inputBuffer.duplicate().order(ByteOrder.nativeOrder()))
      val out = replaceOutputBuffer(size)
      out.put(inputBuffer)
      out.flip()
    }

    private fun measure(b: ByteBuffer) {
      val fmt = inputAudioFormat
      val float = fmt.encoding == C.ENCODING_PCM_FLOAT
      val frames = b.remaining() / fmt.bytesPerFrame
      if (frames == 0) return
      val k = (1 - exp(-2 * PI * 150 / fmt.sampleRate)).toFloat()
      var all = 0f
      var bass = 0f
      val start = b.position()
      for (i in 0 until frames) {
        val p = start + i * fmt.bytesPerFrame
        val v = if (float) b.getFloat(p) else b.getShort(p) / 32768f
        low += k * (v - low)
        all += v * v
        bass += low * low
      }
      feed(sqrt(all / frames), sqrt(bass / frames))
    }

    override fun onReset() { low = 0f }
  }
}
