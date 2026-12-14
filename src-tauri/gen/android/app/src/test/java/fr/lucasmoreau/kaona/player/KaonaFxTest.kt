package fr.lucasmoreau.kaona.player

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.SonicAudioProcessor
import androidx.media3.common.util.UnstableApi
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * KaonaFx.kt without a phone: the two stages around Sonic, fed 16-bit stereo
 * PCM as ExoPlayer's sink feeds them (`./gradlew :app:testArm64DebugUnitTest`).
 */
@androidx.annotation.OptIn(markerClass = [UnstableApi::class])
class KaonaFxTest {
  private val rate = 44100
  private val stereo16 = AudioProcessor.AudioFormat(rate, 2, C.ENCODING_PCM_16BIT)

  @After fun normal() { KaonaFx.settings = KaonaFx.Settings() }

  @Test fun nothingOnGoesThroughUntouched() {
    val input = sine(440.0, 2.0, 0.5)
    val out = run(input, KaonaFx.Blur(), KaonaFx.Room())
    assertArrayEquals(pcm(input), pcm(out))
  }

  @Test fun anotherFormatPlaysAsItIs() {
    // A 5.1 song or 24-bit PCM: the stages stand aside instead of failing the playback.
    for (stage in listOf(KaonaFx.Blur(), KaonaFx.Room())) {
      assertEquals(AudioProcessor.AudioFormat.NOT_SET, stage.configure(AudioProcessor.AudioFormat(rate, 6, C.ENCODING_PCM_16BIT)))
      assertFalse(stage.isActive)
      assertEquals(AudioProcessor.AudioFormat.NOT_SET, stage.configure(AudioProcessor.AudioFormat(rate, 2, C.ENCODING_PCM_24BIT)))
      assertFalse(stage.isActive)
      assertEquals(stereo16, stage.configure(stereo16))
      assertTrue(stage.isActive)
    }
  }

  @Test fun theEffectsComeAfterTheSpeed() {
    // Like the desktop: the blur and the hall on the slowed sound, the hall last.
    val all = KaonaFx.Chain().audioProcessors.toList()
    val sonic = all.indexOfFirst { it is SonicAudioProcessor }
    val blur = all.indexOfFirst { it is KaonaFx.Blur }
    val room = all.indexOfFirst { it is KaonaFx.Room }
    assertTrue("$all", sonic in 0 until blur && blur < room && room == all.size - 1)
  }

  @Test fun stretchedKeepsAHeldNoteClean() {
    // Stretched 8×: a held 440 Hz stays 440 Hz. With the blur before Sonic,
    // Sonic's splices spread it over 400-480 Hz.
    KaonaFx.settings = KaonaFx.Settings(rate = 0.125f, keepPitch = true, smear = true, window = 0.4)
    val chain = KaonaFx.Chain()
    chain.applyPlaybackParameters(KaonaFx.params())
    val out = run(sine(440.0, 3.0, 0.5), *chain.audioProcessors)
    val note = band(out, 434.0, 446.0, 4.0, 10.0)
    val beside = band(out, 395.0, 425.0, 4.0, 10.0) + band(out, 455.0, 485.0, 4.0, 10.0)
    assertTrue("${db(sqrt(beside / note))} dB beside the note", beside < note / 100)
  }

  @Test fun theSoftLimitStaysUnderFullScale() {
    // Stretched with the hall on a held note, the worst case: it rings past
    // full scale, bent under it.
    KaonaFx.settings = KaonaFx.Settings(rate = 0.125f, keepPitch = true, reverb = true, wet = 0.45f, direct = 0.725f, smear = true, window = 0.4)
    val chain = KaonaFx.Chain()
    chain.applyPlaybackParameters(KaonaFx.params())
    val out = run(sine(440.0, 2.0, 0.7), *chain.audioProcessors)
    assertTrue("bent", out.count { abs(it) > 0.9f } > 0)
    assertTrue("peak ${out.maxOf { abs(it) }}", out.all { abs(it) <= 0.981f })
  }

  @Test fun theHallRingsOnThenGoesAway() {
    // 0.6 s of 440 Hz, then silence: the reverb fills the silence, off it stays silent.
    val burst = sine(440.0, 0.6, 0.5) + FloatArray(2 * rate * 2)
    KaonaFx.settings = KaonaFx.Settings(reverb = true)
    val wet = run(burst, KaonaFx.Room())
    val tail = rms(wet, 0.9, 1.1)
    val body = rms(wet, 0.2, 0.4)
    assertTrue("tail ${db(tail / body)} dB", db(tail / body) in -40.0..-3.0)
    KaonaFx.settings = KaonaFx.Settings()
    val dry = run(burst, KaonaFx.Room())
    assertEquals(0.0, rms(dry, 0.9, 1.1), 1e-9)
  }

  @Test fun slowedAndReverbDoNotSaturate() {
    // « Slowed + reverb » on a song mastered loud (peaks at -0.5 dBFS).
    KaonaFx.settings = KaonaFx.Settings(rate = 0.85f, reverb = true, wet = 0.35f, direct = 0.85f)
    val out = run(loud(8.0), KaonaFx.Blur(), sonic(0.85f, 0.85f), KaonaFx.Room())
    val clipped = out.count { abs(it) >= 32767f / 32768f }
    assertTrue("$clipped samples at full scale", clipped < out.size / 10_000)
    assertTrue(out.all { it.isFinite() })
  }

  @Test fun theSmearKeepsThePitch() {
    KaonaFx.settings = KaonaFx.Settings(smear = true, window = 0.4)
    val out = run(sine(440.0, 6.0, 0.5), KaonaFx.Blur())
    // After a window of latency, the same note, about as loud.
    var best = 0.0
    var at = 0.0
    var f = 400.0
    while (f <= 480.0) { val p = power(out, f, 2.0, 5.0); if (p > best) { best = p; at = f }; f += 0.5 }
    assertEquals(440.0, at, 2.0)
    val level = db(rms(out, 2.0, 5.0) / (0.5 / sqrt(2.0)))
    assertTrue("level $level dB", level in -6.0..3.0)
  }

  @Test fun switchingPresetsLeavesNoNoise() {
    // Stretched, then Slowed + reverb, then Normal: nothing left over, nothing broken.
    val input = loud(3.0)
    val stages = arrayOf<AudioProcessor>(KaonaFx.Blur(), KaonaFx.Room())
    for (s in stages) { s.configure(stereo16); s.flush() }
    val settings = listOf(
      KaonaFx.Settings(rate = 0.125f, keepPitch = true, reverb = true, wet = 0.45f, direct = 0.725f, smear = true),
      KaonaFx.Settings(rate = 0.85f, reverb = true),
      KaonaFx.Settings(),
    )
    var last = FloatArray(0)
    for (s in settings) {
      KaonaFx.settings = s
      last = feed(stages, input)
      assertTrue(last.all { it.isFinite() })
    }
    // Back to normal, after the first buffer's fade: the song as it is.
    val n = input.size
    assertArrayEquals(pcm(input.copyOfRange(n / 2, n)), pcm(last.copyOfRange(last.size - n / 2, last.size)))
  }

  // ----- helpers ----------------------------------------------------------------------

  private fun sonic(speed: Float, pitch: Float) = SonicAudioProcessor().apply { setSpeed(speed); setPitch(pitch) }

  private fun sine(freq: Double, seconds: Double, amp: Double): FloatArray {
    val n = (seconds * rate).toInt()
    return FloatArray(n * 2) { i -> (amp * sin(2 * PI * freq * (i / 2) / rate)).toFloat() }
  }

  /** Chords and noise hits at -0.5 dBFS, like scripts' 02 Fort. */
  private fun loud(seconds: Double): FloatArray {
    val n = (seconds * rate).toInt()
    val rnd = java.util.Random(7)
    val x = DoubleArray(n)
    val chords = arrayOf(doubleArrayOf(220.0, 277.2, 329.6), doubleArrayOf(196.0, 246.9, 293.7))
    for (i in 0 until n) {
      val t = i.toDouble() / rate
      val ch = chords[(t / 2).toInt() % 2]
      var v = 0.0
      for (f in ch) v += sin(2 * PI * f * t) + 0.3 * sin(4 * PI * f * t)
      x[i] = v / 4.0
      val hit = (t % 0.5)
      if (hit < 0.08) x[i] += rnd.nextGaussian() * 0.3 * Math.exp(-hit / 0.02)
    }
    val peak = x.maxOf { abs(it) }
    val k = Math.pow(10.0, -0.5 / 20) / peak
    return FloatArray(n * 2) { i -> (x[i / 2] * k).toFloat() }
  }

  private fun run(input: FloatArray, vararg stages: AudioProcessor): FloatArray {
    for (s in stages) { s.configure(stereo16); s.flush() }
    val out = feed(arrayOf(*stages), input).toMutableList()
    // The end: what the stages still hold.
    for ((k, s) in stages.withIndex()) {
      if (!s.isActive) continue
      s.queueEndOfStream()
      var chunk = drain(s)
      for (j in k + 1 until stages.size) if (stages[j].isActive) { stages[j].queueInput(chunk); chunk = drain(stages[j]) }
      out += floats(chunk).toList()
    }
    return out.toFloatArray()
  }

  /** Through every stage, 4096 frames at a time, as a sink would. */
  private fun feed(stages: Array<out AudioProcessor>, input: FloatArray): FloatArray {
    val bytes = pcm(input)
    val out = ArrayList<Float>(input.size)
    var at = 0
    while (at < bytes.size) {
      val len = minOf(4096 * 4, bytes.size - at)
      var chunk = ByteBuffer.allocateDirect(len).order(ByteOrder.nativeOrder()).put(bytes, at, len).also { it.flip() }
      at += len
      for (s in stages) if (s.isActive) { s.queueInput(chunk); chunk = drain(s) }
      for (v in floats(chunk)) out += v
    }
    return out.toFloatArray()
  }

  private fun drain(s: AudioProcessor): ByteBuffer {
    val all = ByteBuffer.allocate(1 shl 22).order(ByteOrder.nativeOrder())
    while (true) {
      val o = s.output
      if (!o.hasRemaining()) break
      all.put(o)
    }
    all.flip()
    return ByteBuffer.allocateDirect(all.remaining()).order(ByteOrder.nativeOrder()).put(all).also { it.flip() }
  }

  private fun pcm(x: FloatArray): ByteArray {
    val b = ByteBuffer.allocate(x.size * 2).order(ByteOrder.nativeOrder())
    for (v in x) b.putShort(Math.round(v * 32768f).coerceIn(-32768, 32767).toShort())
    return b.array()
  }

  private fun floats(b: ByteBuffer): FloatArray {
    val d = b.duplicate().order(ByteOrder.nativeOrder())
    return FloatArray(d.remaining() / 2) { d.short / 32768f }
  }

  private fun rms(x: FloatArray, from: Double, to: Double): Double {
    val a = (from * rate).toInt() * 2
    val b = minOf((to * rate).toInt() * 2, x.size)
    var s = 0.0
    for (i in a until b) s += x[i].toDouble() * x[i]
    return sqrt(s / (b - a))
  }

  /** The power at one frequency (left channel), over a stretch of the signal. */
  private fun power(x: FloatArray, f: Double, from: Double, to: Double): Double {
    var re = 0.0
    var im = 0.0
    val a = (from * rate).toInt()
    val b = minOf((to * rate).toInt(), x.size / 2)
    for (i in a until b) { val w = 2 * PI * f * i / rate; re += x[2 * i] * cos(w); im += x[2 * i] * sin(w) }
    return re * re + im * im
  }

  /** The power between two frequencies, every 0.5 Hz. */
  private fun band(x: FloatArray, lo: Double, hi: Double, from: Double, to: Double): Double {
    var sum = 0.0
    var f = lo
    while (f <= hi) { sum += power(x, f, from, to); f += 0.5 }
    return sum
  }

  private fun db(v: Double) = 20 * log10(v + 1e-12)
}
