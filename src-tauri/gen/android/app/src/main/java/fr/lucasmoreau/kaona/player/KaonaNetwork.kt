package fr.lucasmoreau.kaona.player

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper

/**
 * Mobile data or not, for the stream quality (stream-quality.js): the system's
 * "metered", which looks through a VPN such as Tailscale at the network under
 * it. Told to the page now and at each change (window.__kaonaNet).
 */
object KaonaNetwork {
  private val main = Handler(Looper.getMainLooper())
  private var callback: ConnectivityManager.NetworkCallback? = null
  private var last: Boolean? = null

  fun watch(context: Context) {
    val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    last = null
    tell(cm.isActiveNetworkMetered)
    if (callback != null) return
    val cb = object : ConnectivityManager.NetworkCallback() {
      override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) = tell(cm.isActiveNetworkMetered)
      override fun onLost(network: Network) = tell(cm.isActiveNetworkMetered)
    }
    try { cm.registerDefaultNetworkCallback(cb); callback = cb } catch (e: Exception) { /* the first answer stays */ }
  }

  private fun tell(metered: Boolean) {
    main.post {
      if (last == metered) return@post
      last = metered
      android.util.Log.i("Kaona", "réseau : ${if (metered) "données mobiles" else "wi-fi"}")
      KaonaMedia.webView?.evaluateJavascript("window.__kaonaNet && window.__kaonaNet($metered)", null)
    }
  }
}
