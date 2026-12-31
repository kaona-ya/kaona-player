package fr.lucasmoreau.kaona.player

import android.content.Context
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Downloads the phone makes by itself, Kaona closed (offline-keep.js): the
 * page hands over what its kept lists miss ({ trackId, url, name, ext, cover,
 * coverName, snapshot }), WorkManager runs KaonaDownloadWorker when the
 * network allows (Wi-Fi only by default), and the files go where the app
 * puts its own (offline.rs: <data>/offline/<name>.<ext>). At its next start the
 * page collects them ("downloads-collect", window.__kaonaDownloaded) and
 * records them, then acknowledges ("downloads-ack").
 */
object KaonaDownloads {
  private const val PREFS = "kaona_downloads"
  private const val WORK = "kaona-offline"
  private const val TRIES = 3

  private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  private fun list(context: Context, key: String) = try { JSONArray(prefs(context).getString(key, "[]")) } catch (e: Exception) { JSONArray() }
  private fun save(context: Context, key: String, a: JSONArray) = prefs(context).edit().putString(key, a.toString()).apply()
  private fun ids(a: JSONArray) = (0 until a.length()).mapNotNull { a.optJSONObject(it)?.optString("trackId") }.toSet()

  /** What the page cannot take now: kept, and asked of WorkManager. */
  @Synchronized
  fun schedule(context: Context, items: JSONArray, wifiOnly: Boolean) {
    val pending = list(context, "pending")
    val known = ids(pending) + ids(list(context, "done"))
    var added = 0
    for (i in 0 until items.length()) {
      val it = items.optJSONObject(i) ?: continue
      if (it.optString("trackId").isEmpty() || it.optString("url").isEmpty() || it.optString("trackId") in known) continue
      pending.put(it)
      added += 1
    }
    save(context, "pending", pending)
    prefs(context).edit().putBoolean("wifiOnly", wifiOnly).apply()
    if (pending.length() == 0) return
    android.util.Log.i("Kaona", "hors ligne : $added titre(s) confié(s) au téléphone, ${pending.length()} en attente")
    val net = if (wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED
    val request = OneTimeWorkRequestBuilder<KaonaDownloadWorker>()
      .setConstraints(Constraints.Builder().setRequiredNetworkType(net).setRequiresStorageNotLow(true).build())
      .build()
    // One at a time: a running worker reads the list again for each title.
    WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(WORK, ExistingWorkPolicy.KEEP, request)
  }

  /** Another account on this phone: nothing more is fetched for the last one, and the files made for it go. */
  @Synchronized
  fun clear(context: Context) {
    WorkManager.getInstance(context.applicationContext).cancelUniqueWork(WORK)
    val done = list(context, "done")
    for (i in 0 until done.length()) done.optJSONObject(i)?.let { row ->
      listOf(row.optString("path"), if (row.isNull("coverPath")) "" else row.optString("coverPath")).forEach { if (it.isNotEmpty()) discard(context, it) }
    }
    prefs(context).edit().clear().commit()
  }

  // A file of the app's offline folder only.
  private fun discard(context: Context, path: String) {
    val file = File(path)
    if (file.parentFile?.canonicalFile == dir(context).canonicalFile) file.delete()
  }

  /** The next title to download, or null. */
  @Synchronized
  internal fun next(context: Context): JSONObject? = list(context, "pending").optJSONObject(0)

  @Synchronized
  internal fun finished(context: Context, item: JSONObject, path: String?, size: Long, coverPath: String?) {
    val pending = list(context, "pending")
    // Cleared while it was coming (clear): not kept.
    if (item.optString("trackId") !in ids(pending)) {
      path?.let { discard(context, it) }
      return
    }
    val rest = JSONArray()
    for (i in 0 until pending.length()) {
      val it = pending.optJSONObject(i) ?: continue
      if (it.optString("trackId") != item.optString("trackId")) rest.put(it)
      else if (path == null && it.optInt("tries") + 1 < TRIES) rest.put(it.put("tries", it.optInt("tries") + 1)) // again, at the end
    }
    save(context, "pending", rest)
    if (path != null) {
      val done = list(context, "done")
      done.put(JSONObject()
        .put("trackId", item.optString("trackId"))
        .put("path", path)
        .put("size", size)
        .put("coverPath", coverPath ?: JSONObject.NULL)
        .put("snapshot", item.opt("snapshot") ?: JSONObject.NULL))
      save(context, "done", done)
    }
  }

  /** The files made, to the page (window.__kaonaDownloaded). */
  fun collect(context: Context) {
    val done = list(context, "done")
    KaonaMedia.webView?.evaluateJavascript("window.__kaonaDownloaded && window.__kaonaDownloaded($done)", null)
  }

  /** Recorded by the page: off the list. */
  @Synchronized
  fun ack(context: Context, trackIds: JSONArray) {
    val gone = (0 until trackIds.length()).map { trackIds.optString(it) }.toSet()
    val done = list(context, "done")
    val rest = JSONArray()
    for (i in 0 until done.length()) done.optJSONObject(i)?.let { if (it.optString("trackId") !in gone) rest.put(it) }
    save(context, "done", rest)
  }

  // Letters, digits, dash and underscore only, as offline.rs: a name, never a path.
  private fun safe(s: String, max: Int) = s.filter { it.isLetterOrDigit() || it == '-' || it == '_' }.take(max)

  internal fun dir(context: Context) = File(context.applicationContext.dataDir, "offline").apply { mkdirs() }

  /** One file: to a .part first, renamed once whole (as offline.rs). */
  internal fun fetch(context: Context, url: String, name: String, ext: String): File? {
    val n = safe(name, 64)
    val e = safe(ext, 5).ifEmpty { "bin" }
    if (n.isEmpty() || !(url.startsWith("http://") || url.startsWith("https://"))) return null
    val target = File(dir(context), "$n.$e")
    if (target.isFile && target.length() > 0) return target
    val part = File(dir(context), "$n.$e.part")
    val conn = URL(url).openConnection() as HttpURLConnection
    conn.connectTimeout = 20000
    conn.readTimeout = 60000
    try {
      if (conn.responseCode !in 200..299) {
        android.util.Log.i("Kaona", "hors ligne : le serveur répond ${conn.responseCode} pour $n.$e")
        return null
      }
      conn.inputStream.use { input -> part.outputStream().use { input.copyTo(it, 64 * 1024) } }
      if (part.length() == 0L) { part.delete(); return null }
      if (!part.renameTo(target)) { part.delete(); return null }
      return target
    } catch (ex: Exception) {
      android.util.Log.i("Kaona", "hors ligne : $n.$e impossible (${ex.javaClass.simpleName}: ${LogText.short(ex.message ?: "")})")
      part.delete()
      return null
    } finally {
      conn.disconnect()
    }
  }
}

/**
 * WorkManager's side: the list, one title after the other, until it is empty.
 * A title that fails goes to the end of the list and the work comes back later
 * (WorkManager's growing delay): three failures and it is dropped.
 */
class KaonaDownloadWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    var got = 0
    var failed = false
    while (true) {
      if (isStopped) { failed = true; break }
      val item = KaonaDownloads.next(applicationContext) ?: break
      val file = KaonaDownloads.fetch(applicationContext, item.optString("url"), item.optString("name"), item.optString("ext"))
      var cover: String? = null
      if (file != null && item.optString("cover").startsWith("http")) {
        cover = KaonaDownloads.fetch(applicationContext, item.optString("cover"), item.optString("coverName"), "jpg")?.path
      }
      KaonaDownloads.finished(applicationContext, item, file?.path, file?.length() ?: 0L, cover)
      if (file != null) got += 1 else { failed = true; break }
    }
    android.util.Log.i("Kaona", "hors ligne : $got titre(s) téléchargé(s) par le téléphone")
    // Kaona open: it records them now.
    if (got > 0) KaonaMedia.run("k.offlineKeeper && k.offlineKeeper.collect()")
    val more = KaonaDownloads.next(applicationContext) != null
    return if (failed && more) Result.retry() else Result.success()
  }
}
