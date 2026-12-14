package fr.lucasmoreau.kaona.player

import android.media.audiofx.DynamicsProcessing
import android.os.Build
import org.json.JSONObject
import kotlin.math.sqrt

/**
 * Kaona's ten-band equalizer on Android (Réglages › Son de ce téléphone,
 * audio-output.js): Android's DynamicsProcessing on the ExoPlayer's audio
 * session, with the desktop's bands (32 Hz … 16 kHz), a preamp so a boost
 * does not clip, and a limiter behind. Android 9 and later; the phone's
 * sound only, not a Cast device's.
 */
object KaonaEq {
  private var dp: DynamicsProcessing? = null
  private var session = 0
  private var last: JSONObject? = null

  /** The page's settings: { on, bands: [Hz], gains: [dB], preampDb }. */
  fun apply(sessionId: Int, settings: JSONObject) {
    last = settings
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P || sessionId <= 0) return
    val on = settings.optBoolean("on", false)
    if (!on) { dp?.enabled = false; return }
    val bands = settings.optJSONArray("bands") ?: return
    val gains = settings.optJSONArray("gains") ?: return
    val n = bands.length()
    if (n == 0) return
    try {
      val d = processor(sessionId, n)
      for (i in 0 until n) {
        // A band reaches up to halfway (geometric) to the next one's centre.
        val f = bands.optDouble(i)
        val top = if (i + 1 < n) sqrt(f * bands.optDouble(i + 1)) else 20000.0
        d.setPreEqBandAllChannelsTo(i, DynamicsProcessing.EqBand(true, top.toFloat(), gains.optDouble(i, 0.0).toFloat()))
      }
      d.setInputGainAllChannelsTo(settings.optDouble("preampDb", 0.0).toFloat())
      d.enabled = true
    } catch (e: Exception) {
      android.util.Log.i("Kaona", "égaliseur indisponible : ${e.message}")
    }
  }

  /** The player's session changed (a new ExoPlayer): the same settings on it. */
  fun reattach(sessionId: Int) {
    val s = last ?: return
    if (sessionId == session) return
    release()
    apply(sessionId, s)
  }

  private fun processor(sessionId: Int, bands: Int): DynamicsProcessing {
    dp?.let { if (session == sessionId) return it }
    release()
    val config = DynamicsProcessing.Config.Builder(
      DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION,
      2, // channels
      true, bands, // pre-EQ
      false, 0, // multi-band compressor
      false, 0, // post-EQ
      true // limiter
    ).build()
    val d = DynamicsProcessing(0, sessionId, config)
    d.setLimiterAllChannelsTo(DynamicsProcessing.Limiter(true, true, 0, 1f, 60f, 10f, -1f, 0f))
    dp = d
    session = sessionId
    return d
  }

  fun release() {
    try { dp?.release() } catch (e: Exception) { /* gone */ }
    dp = null
    session = 0
  }
}
