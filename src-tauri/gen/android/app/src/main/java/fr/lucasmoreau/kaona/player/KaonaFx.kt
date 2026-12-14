package fr.lucasmoreau.kaona.player

import android.content.Context
import androidx.media3.common.C
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.AudioProcessorChain
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import org.json.JSONObject
import java.nio.ByteBuffer
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tanh

/**
 * Speed, reverb and « Stretched » on Android (the `fx` command,
 * src/app/native-fx.js): the desktop's « Slowed + reverb », « Slowed more »,
 * « Sped up » and « Stretched » for ExoPlayer, as KaonaFx.swift does them for
 * the iPhone.
 *
 * - The speed is ExoPlayer's own (PlaybackParameters, Sonic): the pitch
 *   follows it, the « slowed » sound, unless « Garder la hauteur ».
 * - PaulStretch's smear and the reverb are two AudioProcessors after Sonic
 *   in each player's sink (one per ExoPlayer: the crossfade's two play at
 *   once), on the slowed sound as on the desktop. The smear of
 *   paulstretch-core.js at 1× (its window, (1 - x²)^1.25, the magnitudes
 *   kept, the phases drawn at random, half-window overlap): before Sonic,
 *   Sonic's splices of the blurred sound spread a held note over ±40 Hz,
 *   after it the note stays as clean as the desktop's. Then a dark hall
 *   (Freeverb's combs and all-passes, damped, after a 160 Hz high-pass) at the
 *   desktop's wet and direct levels, a soft limit under full scale: before
 *   Sonic, its tail would be slowed with the song, 3 s of hall becoming 25 at 8×.
 * - « Stretched » is the player slowed down 2 to 10 times (0.1 is ExoPlayer's
 *   slowest), pitch kept, with the smear and the reverb.
 * The phone's sound only: a Cast device plays the song as it is. A song in
 * another format than mono or stereo (5.1…) plays as it is too, speed aside.
 */
@androidx.annotation.OptIn(markerClass = [UnstableApi::class])
object KaonaFx {
  class Settings(
    val rate: Float = 1f,
    val keepPitch: Boolean = false,
    val reverb: Boolean = false,
    val wet: Float = 0.35f,
    val direct: Float = 0.85f,
    val smear: Boolean = false,
    val window: Double = 0.4,
  )

  @Volatile var settings = Settings()
    internal set

  /** The page's word (native-fx.js nativeFxArgs). */
  fun set(args: JSONObject) {
    settings = Settings(
      rate = args.optDouble("rate", 1.0).toFloat().coerceIn(0.1f, 2f),
      keepPitch = args.optBoolean("keepPitch", false),
      reverb = args.optBoolean("reverb", false),
      wet = args.optDouble("wet", 0.35).toFloat().coerceIn(0f, 1f),
      direct = args.optDouble("direct", 0.85).toFloat().coerceIn(0f, 1f),
      smear = args.optBoolean("smear", false),
      window = args.optDouble("window", 0.4).coerceIn(0.05, 1.0),
    )
  }

  /** ExoPlayer's speed and pitch for these settings. */
  fun params(): PlaybackParameters {
    val s = settings
    return PlaybackParameters(s.rate, if (s.keepPitch) 1f else s.rate)
  }

  /** A player's renderers, its sink with the effects around Sonic (new ones each). */
  fun renderers(context: Context) = object : DefaultRenderersFactory(context.applicationContext) {
    override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioTrackPlaybackParams: Boolean): AudioSink =
      DefaultAudioSink.Builder(context)
        .setEnableFloatOutput(enableFloatOutput)
        .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
        .setAudioProcessorChain(Chain())
        .build()
  }

  /**
   * ExoPlayer's own chain (silence skipping, then Sonic for the speed), with
   * the smear and the hall after it, then the visualizer's probe (KaonaMeter).
   * The speed and the clock stay Sonic's: every stage gives out as many
   * frames as it gets.
   */
  class Chain : AudioProcessorChain {
    private val inner = DefaultAudioSink.DefaultAudioProcessorChain()
    private val all: Array<AudioProcessor> = inner.audioProcessors + Blur() + Room() + KaonaMeter.Probe()
    override fun getAudioProcessors(): Array<AudioProcessor> = all
    override fun applyPlaybackParameters(playbackParameters: PlaybackParameters): PlaybackParameters = inner.applyPlaybackParameters(playbackParameters)
    override fun applySkipSilenceEnabled(skipSilenceEnabled: Boolean): Boolean = inner.applySkipSilenceEnabled(skipSilenceEnabled)
    override fun getMediaDuration(playoutDuration: Long): Long = inner.getMediaDuration(playoutDuration)
    override fun getSkippedOutputFrameCount(): Long = inner.skippedOutputFrameCount
  }

  // ----- the two stages -------------------------------------------------------------

  /**
   * A stage of the sink: 16-bit or float PCM, mono or stereo, a frame at a
   * time. Another format (5.1…) and the stage stands aside: the song plays as
   * it is rather than not at all.
   */
  abstract class Stage : BaseAudioProcessor() {
    protected var rate = 44100
    private var channels = 2
    private var float = false
    protected var outL = 0f
    protected var outR = 0f

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
      val enc = inputAudioFormat.encoding
      if (enc != C.ENCODING_PCM_16BIT && enc != C.ENCODING_PCM_FLOAT) return AudioProcessor.AudioFormat.NOT_SET
      if (inputAudioFormat.channelCount !in 1..2) return AudioProcessor.AudioFormat.NOT_SET
      return inputAudioFormat
    }

    /** Nothing to do for this buffer: the sound goes through as it is. */
    protected abstract fun idle(s: Settings): Boolean

    /** Before a buffer of so many frames, after it. */
    protected open fun begin(s: Settings, frames: Int) {}
    protected open fun end() {}

    /** The i-th frame of the buffer in, outL and outR out. */
    protected abstract fun frame(i: Int, l: Float, r: Float)

    override fun queueInput(inputBuffer: ByteBuffer) {
      val size = inputBuffer.remaining()
      if (size == 0) return
      val out = replaceOutputBuffer(size)
      val fmt = inputAudioFormat
      rate = fmt.sampleRate
      channels = fmt.channelCount
      float = fmt.encoding == C.ENCODING_PCM_FLOAT
      val s = settings
      if (idle(s)) {
        out.put(inputBuffer)
        out.flip()
        return
      }
      val frames = size / fmt.bytesPerFrame
      begin(s, frames)
      for (i in 0 until frames) {
        val l = read(inputBuffer)
        val r = if (channels == 2) read(inputBuffer) else l
        frame(i, l, r)
        write(out, outL)
        if (channels == 2) write(out, outR)
      }
      end()
      out.flip()
    }

    private fun read(b: ByteBuffer): Float = if (float) b.float else b.short / 32768f

    // Above -1 dB, bent towards a ceiling just under full scale rather than
    // clipped at it: PaulStretch's blur and a held note stretched with the
    // hall can ring past it.
    protected fun soft(v: Float): Float {
      val a = abs(v)
      if (a <= KNEE) return v
      val bent = KNEE + (CEILING - KNEE) * tanh((a - KNEE) / (CEILING - KNEE))
      return if (v < 0) -bent else bent
    }

    private fun write(b: ByteBuffer, v: Float) {
      if (float) b.putFloat(v) else b.putShort((v.coerceIn(-1f, 1f) * 32767f).toInt().toShort())
    }

    // A seek, a new song after a gap: the old sound does not ring on.
    override fun onReset() = onFlush()
  }

  /** PaulStretch's smear (« Stretched »), on the slowed song. */
  class Blur : Stage() {
    private var smear: Smear? = null

    override fun idle(s: Settings): Boolean {
      if (!s.smear) { smear = null; return true }
      val n = Smear.size(s.window, rate)
      if (smear?.n != n) smear = Smear(n)
      return false
    }

    override fun frame(i: Int, l: Float, r: Float) {
      val sm = smear ?: run { outL = l; outR = r; return }
      sm.push(l, r)
      outL = soft(sm.outL * LEVEL)
      outR = soft(sm.outR * LEVEL)
    }

    override fun onFlush() { smear = null }
  }

  /** The dark hall, faded in and out over a buffer when it is turned on or off. */
  class Room : Stage() {
    private var hall: Hall? = null
    private var wetGain = 0f
    private var directGain = 1f
    private var w0 = 0f
    private var w1 = 0f
    private var d0 = 1f
    private var d1 = 1f
    private var step = 1f

    override fun idle(s: Settings): Boolean {
      if (!s.reverb && wetGain < 1e-4f) {
        hall = null
        wetGain = 0f
        directGain = 1f
        return true
      }
      if (hall == null) hall = Hall(rate)
      return false
    }

    override fun begin(s: Settings, frames: Int) {
      w0 = wetGain
      w1 = if (s.reverb) s.wet else 0f
      d0 = directGain
      d1 = if (s.reverb) s.direct else 1f
      step = if (frames > 1) 1f / (frames - 1) else 1f
    }

    override fun frame(i: Int, l: Float, r: Float) {
      val h = hall ?: run { outL = l; outR = r; return }
      val k = i * step
      h.push(l, r)
      val wet = w0 + (w1 - w0) * k
      val dir = d0 + (d1 - d0) * k
      outL = soft(l * dir + h.outL * wet)
      outR = soft(r * dir + h.outR * wet)
    }

    override fun end() {
      wetGain = w1
      directGain = d1
    }

    override fun onFlush() {
      hall = null
      wetGain = 0f
      directGain = 1f
    }
  }

  /** PaulStretch's output is quieter than the song (speed-fx.js LEVEL). */
  private const val LEVEL = 1.5f

  /** Where the stages' soft limit starts bending (-1 dB), and its ceiling. */
  private const val KNEE = 0.89f
  private const val CEILING = 0.98f

  // ----- PaulStretch's smear at 1× -----------------------------------------------------

  /**
   * paulstretch-core.js with a stretch of 1, a frame at a time: every half
   * window, the last window of both channels in one complex FFT (L + iR), each
   * channel's magnitudes with phases drawn at random, back, windowed again
   * and overlapped by half. A window of latency.
   */
  class Smear(val n: Int) {
    private val half = n / 2
    private val win = DoubleArray(n) { i -> val x = -1.0 + 2.0 * i / (n - 1); (1 - x * x).coerceAtLeast(0.0).pow(1.25) }
    private val inL = DoubleArray(n)
    private val inR = DoubleArray(n)
    private val re = DoubleArray(n)
    private val im = DoubleArray(n)
    private val oldL = DoubleArray(n)
    private val oldR = DoubleArray(n)
    private val blockL = FloatArray(half)
    private val blockR = FloatArray(half)
    private val fft = Fft(n)
    private var pos = 0
    private var seed = 0x51f15e
    var outL = 0f
      private set
    var outR = 0f
      private set

    fun push(l: Float, r: Float) {
      inL[half + pos] = l.toDouble()
      inR[half + pos] = r.toDouble()
      outL = blockL[pos]
      outR = blockR[pos]
      pos++
      if (pos == half) { step(); pos = 0 }
    }

    private fun alea(): Double {
      seed = seed xor (seed shl 13)
      seed = seed xor (seed ushr 17)
      seed = seed xor (seed shl 5)
      return (seed.toLong() and 0xffffffffL) / 4294967296.0
    }

    private fun step() {
      for (i in 0 until n) { re[i] = inL[i] * win[i]; im[i] = inR[i] * win[i] }
      fft.transform(re, im, false)
      for (k in 1 until half) {
        val zr = re[k]; val zi = im[k]; val wr = re[n - k]; val wi = im[n - k]
        val ar = zr + wr; val ai = zi - wi; val br = zi + wi; val bi = wr - zr
        val mx = 0.5 * sqrt(ar * ar + ai * ai)
        val my = 0.5 * sqrt(br * br + bi * bi)
        val px = alea() * 2 * PI
        val py = alea() * 2 * PI
        val xr = mx * cos(px); val xi = mx * sin(px); val yr = my * cos(py); val yi = my * sin(py)
        re[k] = xr - yi; im[k] = xi + yr
        re[n - k] = xr + yi; im[n - k] = yr - xi
      }
      for (k in intArrayOf(0, half)) {
        val mx = abs(re[k]); val my = abs(im[k])
        re[k] = mx * cos(alea() * 2 * PI); im[k] = my * sin(alea() * 2 * PI)
      }
      fft.transform(re, im, true)
      val k1 = 1.0 / n
      for (i in 0 until half) {
        blockL[i] = (re[i] * k1 * win[i] + oldL[half + i]).coerceIn(-1.0, 1.0).toFloat()
        blockR[i] = (im[i] * k1 * win[i] + oldR[half + i]).coerceIn(-1.0, 1.0).toFloat()
      }
      for (i in 0 until n) { oldL[i] = re[i] * k1 * win[i]; oldR[i] = im[i] * k1 * win[i] }
      // The window moves on by half its length.
      System.arraycopy(inL, half, inL, 0, half)
      System.arraycopy(inR, half, inR, 0, half)
    }

    companion object {
      /** paulstretch-core.js windowFor: the power of two nearest the window, 1024 to 65536. */
      fun size(seconds: Double, rate: Int): Int {
        val v = ((if (seconds > 0) seconds else 0.25) * (if (rate > 0) rate else 44100)).coerceAtLeast(1.0)
        val p = 2.0.pow(Math.round(Math.log(v) / Math.log(2.0)).toDouble())
        return p.coerceIn(1024.0, 65536.0).toInt()
      }
    }
  }

  /** paulstretch-core.js fft(): iterative radix-2, in place. */
  class Fft(private val n: Int) {
    private val cosT = DoubleArray(n / 2) { cos(2 * PI * it / n) }
    private val sinT = DoubleArray(n / 2) { sin(2 * PI * it / n) }
    private val rev = IntArray(n).also { r ->
      val lev = Integer.numberOfTrailingZeros(n)
      for (i in 0 until n) {
        var x = i; var v = 0
        for (b in 0 until lev) { v = (v shl 1) or (x and 1); x = x shr 1 }
        r[i] = v
      }
    }

    fun transform(re: DoubleArray, im: DoubleArray, inverse: Boolean) {
      for (i in 0 until n) {
        val j = rev[i]
        if (j > i) {
          var t = re[i]; re[i] = re[j]; re[j] = t
          t = im[i]; im[i] = im[j]; im[j] = t
        }
      }
      var size = 2
      while (size <= n) {
        val halfSize = size shr 1
        val stepT = n / size
        var i = 0
        while (i < n) {
          var k = 0
          for (j in i until i + halfSize) {
            val l = j + halfSize
            val c = cosT[k]
            val s = if (inverse) sinT[k] else -sinT[k]
            val tr = re[l] * c - im[l] * s
            val ti = re[l] * s + im[l] * c
            re[l] = re[j] - tr; im[l] = im[j] - ti
            re[j] += tr; im[j] += ti
            k += stepT
          }
          i += size
        }
        size = size shl 1
      }
    }
  }

  // ----- the dark hall ----------------------------------------------------------------

  /**
   * A dark hall in the spirit of the desktop's impulse (3.2 s, a low-pass
   * closing in): Freeverb's eight damped combs and four all-passes per
   * channel (the right one spread by 23 samples), fed the mid of the song
   * after a 160 Hz high-pass.
   */
  class Hall(rate: Int) {
    private val scale = rate / 44100.0
    private val combsL = COMBS.map { Comb((it * scale).toInt().coerceAtLeast(1)) }
    private val combsR = COMBS.map { Comb(((it + SPREAD) * scale).toInt().coerceAtLeast(1)) }
    private val passesL = PASSES.map { Allpass((it * scale).toInt().coerceAtLeast(1)) }
    private val passesR = PASSES.map { Allpass(((it + SPREAD) * scale).toInt().coerceAtLeast(1)) }
    // One-pole high-pass at 160 Hz on the mid.
    private val hp = exp(-2 * PI * 160.0 / rate).toFloat()
    private var hpX = 0f
    private var hpY = 0f
    var outL = 0f
      private set
    var outR = 0f
      private set

    fun push(l: Float, r: Float) {
      val mid = (l + r) * 0.5f
      hpY = hp * (hpY + mid - hpX)
      hpX = mid
      val x = hpY * FIXED_GAIN
      var a = 0f
      var b = 0f
      for (c in combsL) a += c.process(x)
      for (c in combsR) b += c.process(x)
      for (p in passesL) a = p.process(a)
      for (p in passesR) b = p.process(b)
      outL = a * SCALE_WET
      outR = b * SCALE_WET
    }

    private class Comb(size: Int) {
      private val buf = FloatArray(size)
      private var i = 0
      private var store = 0f
      fun process(x: Float): Float {
        val y = buf[i]
        store = y * (1 - DAMP) + store * DAMP
        buf[i] = x + store * FEEDBACK
        if (++i >= buf.size) i = 0
        return y
      }
    }

    private class Allpass(size: Int) {
      private val buf = FloatArray(size)
      private var i = 0
      fun process(x: Float): Float {
        val b = buf[i]
        val y = -x + b
        buf[i] = x + b * 0.5f
        if (++i >= buf.size) i = 0
        return y
      }
    }

    companion object {
      private val COMBS = intArrayOf(1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617)
      private val PASSES = intArrayOf(556, 441, 341, 225)
      private const val SPREAD = 23
      private const val FIXED_GAIN = 0.015f
      private const val SCALE_WET = 3f
      // Freeverb's room 0.9 (a long hall) and damping 0.7 (a dark one).
      private const val FEEDBACK = 0.9f * 0.28f + 0.7f
      private const val DAMP = 0.7f * 0.4f
    }
  }
}
