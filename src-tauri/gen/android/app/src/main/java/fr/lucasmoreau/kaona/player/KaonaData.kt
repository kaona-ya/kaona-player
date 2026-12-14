package fr.lucasmoreau.kaona.player

import android.app.usage.NetworkStats
import android.app.usage.NetworkStatsManager
import android.content.Context
import android.net.ConnectivityManager
import android.os.Handler
import android.os.Looper
import android.os.Process
import kotlin.concurrent.thread

/**
 * What Kaona used over mobile data since a given time (data-usage.js), as
 * Android counts it for the app: received and sent, every network type the
 * system calls mobile. An app reads its own figures without any permission.
 * Answered to the page: window.__kaonaData(bytes).
 */
object KaonaData {
  private val main = Handler(Looper.getMainLooper())

  fun report(context: Context, since: Long) {
    val app = context.applicationContext
    thread(name = "kaona-data") {
      val bytes = try { mobileBytes(app, since, System.currentTimeMillis()) } catch (e: Exception) {
        android.util.Log.w("Kaona", "données mobiles : ${e.message}")
        -1L
      }
      main.post {
        if (bytes < 0) return@post
        KaonaMedia.webView?.evaluateJavascript("window.__kaonaData && window.__kaonaData($bytes)", null)
      }
    }
  }

  private fun mobileBytes(context: Context, start: Long, end: Long): Long {
    val nsm = context.getSystemService(NetworkStatsManager::class.java) ?: return 0
    val me = Process.myUid()
    var total = 0L
    @Suppress("DEPRECATION")
    nsm.querySummary(ConnectivityManager.TYPE_MOBILE, null, start, end).use { stats ->
      val b = NetworkStats.Bucket()
      while (stats.hasNextBucket()) {
        stats.getNextBucket(b)
        if (b.uid == me) total += b.rxBytes + b.txBytes
      }
    }
    return total
  }
}
