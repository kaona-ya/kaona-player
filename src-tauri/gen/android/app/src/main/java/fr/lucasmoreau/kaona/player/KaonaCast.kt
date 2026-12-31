package fr.lucasmoreau.kaona.player

import android.app.Activity
import android.content.Context
import android.net.wifi.WifiManager
import android.os.PowerManager
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import androidx.media3.cast.CastPlayer
import androidx.media3.cast.SessionAvailabilityListener
import androidx.mediarouter.app.MediaRouteChooserDialog
import androidx.mediarouter.app.MediaRouteControllerDialog
import com.google.android.gms.cast.CastMediaControlIntent
import androidx.mediarouter.media.MediaRouteSelector
import androidx.mediarouter.media.MediaRouter
import com.google.android.gms.cast.framework.CastContext
import com.google.android.gms.cast.framework.CastSession
import com.google.android.gms.cast.framework.SessionManagerListener
import com.google.android.gms.cast.framework.CastOptions
import com.google.android.gms.cast.framework.OptionsProvider
import com.google.android.gms.cast.framework.SessionProvider
import com.google.android.gms.cast.framework.media.CastMediaOptions

/**
 * Google Cast: Kaona plays on a Chromecast, a TV or a speaker of the house.
 * The page does not know: KaonaAudio swaps its ExoPlayer for a CastPlayer (the
 * same commands, the same events), so the queue, the next track, the lock
 * screen and the car stay Kaona's on the phone. A source the Cast device
 * cannot reach goes through the phone (KaonaRelay.kt).
 *
 * Google's Default Media Receiver: nothing to register, nothing on a server.
 */
object KaonaCast {
  private var context: CastContext? = null
  var player: CastPlayer? = null
    private set
  private var wake: PowerManager.WakeLock? = null
  private var wifi: WifiManager.WifiLock? = null
  // The device chosen last, and whether it was asked again (retry).
  private var lastRoute: MediaRouter.RouteInfo? = null
  private var retried = false

  /** Started with the page (KaonaPlugin.load); nothing without Google Play services. */
  fun init(app: Context) {
    if (context != null) return
    val cast = try { CastContext.getSharedInstance(app.applicationContext) } catch (e: Exception) {
      android.util.Log.i("Kaona", "Cast indisponible : ${e.message}")
      return
    }
    context = cast
    val p = CastPlayer(cast)
    p.setSessionAvailabilityListener(object : SessionAvailabilityListener {
      override fun onCastSessionAvailable() {
        val name = cast.sessionManager.currentCastSession?.castDevice?.friendlyName ?: "Cast"
        android.util.Log.i("Kaona", "Cast : diffusion sur $name")
        hold(app, true)
        // Only this device may read what the phone relays (KaonaRelay).
        KaonaRelay.castTo(deviceAddress())
        KaonaAudio.useCast(app, p)
        KaonaMedia.remoteVolume(app, true)
        KaonaMedia.webView?.evaluateJavascript("window.__kaonaCast && window.__kaonaCast(${org.json.JSONObject.quote(name)})", null)
      }

      override fun onCastSessionUnavailable() {
        android.util.Log.i("Kaona", "Cast : fin de la diffusion")
        KaonaAudio.useLocal(app)
        KaonaMedia.remoteVolume(app, false)
        hold(app, false)
        KaonaRelay.stop()
        KaonaMedia.webView?.evaluateJavascript("window.__kaonaCast && window.__kaonaCast(null)", null)
      }
    })
    player = p
    watchFailures(app, cast)
  }

  // A TV that is still waking refuses the first connection (error 2251 on
  // Lucas's LG): asked again once, a moment later.
  private fun watchFailures(app: Context, cast: CastContext) {
    val router = MediaRouter.getInstance(app.applicationContext)
    val selector = cast.mergedSelector ?: MediaRouteSelector.EMPTY
    router.addCallback(selector, object : MediaRouter.Callback() {
      override fun onRouteSelected(router: MediaRouter, route: MediaRouter.RouteInfo, reason: Int) {
        if (!route.isDefault) lastRoute = route
      }
    })
    cast.sessionManager.addSessionManagerListener(object : SessionManagerListener<CastSession> {
      override fun onSessionStartFailed(session: CastSession, error: Int) {
        val route = lastRoute ?: return
        if (retried) { retried = false; return }
        retried = true
        android.util.Log.i("Kaona", "Cast : ${route.name} a refusé ($error), nouvel essai")
        android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ try { router.selectRoute(route) } catch (e: Exception) { /* gone */ } }, 2000)
      }
      override fun onSessionStarted(session: CastSession, sessionId: String) { retried = false }
      override fun onSessionStarting(session: CastSession) {}
      override fun onSessionEnding(session: CastSession) {}
      override fun onSessionEnded(session: CastSession, error: Int) {}
      override fun onSessionResuming(session: CastSession, sessionId: String) {}
      override fun onSessionResumed(session: CastSession, wasSuspended: Boolean) {}
      override fun onSessionResumeFailed(session: CastSession, error: Int) {}
      override fun onSessionSuspended(session: CastSession, reason: Int) {}
    }, CastSession::class.java)
  }

  val casting: Boolean get() = player?.isCastSessionAvailable == true

  fun deviceName(): String? = context?.sessionManager?.currentCastSession?.castDevice?.friendlyName

  /**
   * The Cast device's IPv4 address on the Wi-Fi, for the relay, which listens
   * in IPv4 (null: unknown, the relay then takes the first client).
   */
  @Suppress("DEPRECATION")
  fun deviceAddress(): String? = try {
    context?.sessionManager?.currentCastSession?.castDevice?.inetAddress
      ?.takeIf { it is java.net.Inet4Address }?.hostAddress
  } catch (e: Exception) { null }

  /** The Cast device's volume, 0..1, and the volume keys' steps (KaonaMedia.remoteVolume). */
  fun volume(): Double = try { context?.sessionManager?.currentCastSession?.volume ?: 0.0 } catch (e: Exception) { 0.0 }

  fun volumeBy(delta: Double) {
    val s = context?.sessionManager?.currentCastSession ?: return
    try { s.volume = (s.volume + delta).coerceIn(0.0, 1.0) } catch (e: Exception) { /* not now */ }
  }

  /**
   * The output button (mobile.js): while casting, the Cast device's dialog
   * (volume, stop); otherwise a choice between Cast and the phone's outputs.
   */
  fun choose(activity: Activity, phoneOutputs: () -> Unit) {
    val cast = context
    if (cast == null) { phoneOutputs(); return }
    if (casting) {
      MediaRouteControllerDialog(activity).show()
      return
    }
    MaterialAlertDialogBuilder(activity)
      .setTitle(R.string.cast_title)
      .setItems(arrayOf(activity.getString(R.string.cast_tv), activity.getString(R.string.cast_phone))) { _, which ->
        if (which == 0) {
          val selector = cast.mergedSelector ?: return@setItems
          MediaRouteChooserDialog(activity).apply { routeSelector = selector }.show()
        } else phoneOutputs()
      }
      .show()
  }

  // While casting, the phone keeps its Wi-Fi and its processor awake even
  // locked: it relays the stream and moves the queue on.
  private fun hold(app: Context, on: Boolean) {
    if (on) {
      if (wake == null) {
        val pm = app.getSystemService(Context.POWER_SERVICE) as PowerManager
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "kaona:cast").apply { setReferenceCounted(false); acquire(6 * 60 * 60 * 1000L) }
      }
      if (wifi == null) {
        val wm = app.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        @Suppress("DEPRECATION")
        wifi = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "kaona:cast").apply { setReferenceCounted(false); acquire() }
      }
    } else {
      wake?.let { if (it.isHeld) it.release() }
      wake = null
      wifi?.let { if (it.isHeld) it.release() }
      wifi = null
    }
  }
}

/** Cast's options (AndroidManifest.xml): Google's receiver, Kaona's own notification. */
class KaonaCastOptions : OptionsProvider {
  override fun getCastOptions(context: Context): CastOptions =
    CastOptions.Builder()
      .setReceiverApplicationId(CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID)
      .setCastMediaOptions(CastMediaOptions.Builder().setNotificationOptions(null).setMediaSessionEnabled(false).build())
      .setStopReceiverApplicationWhenEndingSession(true)
      .build()

  override fun getAdditionalSessionProviders(context: Context): List<SessionProvider>? = null
}
