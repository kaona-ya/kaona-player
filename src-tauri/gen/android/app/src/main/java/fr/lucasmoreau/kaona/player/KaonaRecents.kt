package fr.lucasmoreau.kaona.player

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * The home screen's grids of covers, like the iPhone's widgets, eight at most;
 * a touch plays the item through window.kaona.playItem (MainActivity.ACTION_PLAY_ITEM):
 *  - « Récents »: the last albums, playlists and tracks played (the page's
 *    "recent" message, ios-bridge.js);
 *  - « Épinglées »: the playlists pinned in the library ("pinned").
 */
abstract class KaonaGrid : AppWidgetProvider() {
  /** One grid: where its list is kept, its widget class, its title, its touches' codes. */
  class Spec(val prefs: String, val cls: Class<out KaonaGrid>, val layout: Int, val title: Int, val empty: Int, val codes: Int)

  abstract val spec: Spec

  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    manager.updateAppWidget(ids, views(context, spec))
  }

  companion object {
    private const val CELLS = 8
    private val CELL_IDS = intArrayOf(R.id.r0, R.id.r1, R.id.r2, R.id.r3, R.id.r4, R.id.r5, R.id.r6, R.id.r7)
    private val main = Handler(Looper.getMainLooper())
    private val covers = mutableMapOf<String, Bitmap>() // url -> small bitmap
    private val loading = mutableSetOf<String>()
    private val specs get() = listOf(KaonaRecents.SPEC, KaonaPinned.SPEC)

    /** The page's list: kept on the phone, then the widgets are redrawn. */
    fun set(context: Context, spec: Spec, items: JSONArray) {
      context.applicationContext.getSharedPreferences(spec.prefs, Context.MODE_PRIVATE).edit().putString("items", items.toString()).apply()
      refresh(context, spec)
      KaonaShortcuts.publish(context)
    }

    internal fun items(context: Context, spec: Spec): List<JSONObject> {
      val raw = context.applicationContext.getSharedPreferences(spec.prefs, Context.MODE_PRIVATE).getString("items", null) ?: return emptyList()
      val arr = try { JSONArray(raw) } catch (e: Exception) { return emptyList() }
      return (0 until minOf(arr.length(), CELLS)).mapNotNull { arr.optJSONObject(it) }
    }

    fun refreshAll(context: Context) { for (s in specs) refresh(context, s) }

    fun refresh(context: Context, spec: Spec) {
      val manager = AppWidgetManager.getInstance(context)
      val ids = manager.getAppWidgetIds(ComponentName(context, spec.cls))
      if (ids.isNotEmpty()) manager.updateAppWidget(ids, views(context, spec))
    }

    fun views(context: Context, spec: Spec): RemoteViews {
      val v = RemoteViews(context.packageName, spec.layout)
      val list = items(context, spec)
      v.setTextViewText(R.id.r_title, context.getString(if (list.isEmpty()) spec.empty else spec.title))
      for ((i, cell) in CELL_IDS.withIndex()) {
        val it = list.getOrNull(i)
        if (it == null) { v.setViewVisibility(cell, View.INVISIBLE); continue }
        v.setViewVisibility(cell, View.VISIBLE)
        val url = it.optString("cover")
        val bitmap = covers[url]
        if (url.isEmpty()) v.setImageViewBitmap(cell, nameTile(it.optString("title")))
        else if (bitmap != null) v.setImageViewBitmap(cell, bitmap) else {
          v.setImageViewResource(cell, R.drawable.launch_orb)
          if (url.isNotEmpty()) load(context, url)
        }
        v.setContentDescription(cell, it.optString("title"))
        val play = Intent(context, MainActivity::class.java)
          .setAction(MainActivity.ACTION_PLAY_ITEM)
          .putExtra("kind", it.optString("kind"))
          .putExtra("id", it.optString("id"))
          .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
        v.setOnClickPendingIntent(cell, PendingIntent.getActivity(context, spec.codes + i, play, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
      }
      val open = PendingIntent.getActivity(context, spec.codes - 1, Intent(context, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      v.setOnClickPendingIntent(R.id.r_title, open)
      return v
    }

    // No cover: the name on Kaona's violet, so two playlists stay apart.
    private val tiles = mutableMapOf<String, Bitmap>()
    private fun nameTile(title: String): Bitmap = tiles.getOrPut(title) {
      val size = 160
      val b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
      val c = android.graphics.Canvas(b)
      val bg = android.graphics.Paint().apply {
        shader = android.graphics.LinearGradient(0f, 0f, size.toFloat(), size.toFloat(), 0xFF6B4FA8.toInt(), 0xFF2B2F45.toInt(), android.graphics.Shader.TileMode.CLAMP)
      }
      c.drawRect(0f, 0f, size.toFloat(), size.toFloat(), bg)
      val text = android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFFFFFFFF.toInt(); textSize = 22f; typeface = android.graphics.Typeface.DEFAULT_BOLD
      }
      val layout = android.text.StaticLayout.Builder.obtain(title, 0, title.length, text, size - 24)
        .setMaxLines(4).setEllipsize(android.text.TextUtils.TruncateAt.END).build()
      c.translate(12f, size - 12f - layout.height)
      layout.draw(c)
      b
    }

    // A cover over the network, or on the phone for an offline album
    // (http://asset.localhost/<path>, as in KaonaAudio), made small (a widget
    // travels in one parcel), then the widgets again.
    private fun load(context: Context, url: String) {
      synchronized(loading) { if (!loading.add(url)) return }
      val app = context.applicationContext
      thread(name = "kaona-grid-cover") {
        val bitmap = fetchCover(url, 160)
        main.post {
          synchronized(loading) { loading.remove(url) }
          if (bitmap != null) {
            covers[url] = bitmap
            if (covers.size > 32) covers.remove(covers.keys.first())
            for (s in specs) refresh(app, s)
          }
        }
      }
    }
  }
}

/**
 * A cover over the network, or on the phone for an offline album
 * (http://asset.localhost/<path>, as in KaonaAudio), square and small; null if
 * it can't be had. Not on the main thread.
 */
internal fun fetchCover(url: String, side: Int): Bitmap? = try {
  val asset = Regex("^(?:asset://localhost/|https?://asset\\.localhost/)(.+)$").find(url)
  val full = if (asset != null) BitmapFactory.decodeFile(Uri.decode(asset.groupValues[1])) else {
    val conn = URL(url).openConnection() as HttpURLConnection
    conn.connectTimeout = 8000
    conn.readTimeout = 8000
    conn.inputStream.use { BitmapFactory.decodeStream(it) }
  }
  full?.let { squareCover(it, side) }
} catch (e: Exception) { null }

/**
 * A cover for a widget: its centre cropped to a square, then made small (a
 * widget travels in one parcel). A cover that is not square fills its cell
 * instead of being stretched (like the iPhone's widgets).
 */
internal fun squareCover(b: Bitmap, side: Int): Bitmap {
  val edge = minOf(b.width, b.height)
  val square = if (b.width == b.height) b else Bitmap.createBitmap(b, (b.width - edge) / 2, (b.height - edge) / 2, edge, edge)
  return if (edge <= side) square else Bitmap.createScaledBitmap(square, side, side, true)
}

/** « Récents » (KaonaGrid). */
class KaonaRecents : KaonaGrid() {
  companion object {
    val SPEC = Spec("kaona_recents", KaonaRecents::class.java, R.layout.widget_recent, R.string.recent_title, R.string.recent_title, 100)
    fun set(context: Context, items: JSONArray) = KaonaGrid.set(context, SPEC, items)
  }
  override val spec get() = SPEC
}

/** « Épinglées » (KaonaGrid): the library's pinned playlists. */
class KaonaPinned : KaonaGrid() {
  companion object {
    val SPEC = Spec("kaona_pinned", KaonaPinned::class.java, R.layout.widget_pinned, R.string.pinned_title, R.string.pinned_empty, 200)
    fun set(context: Context, items: JSONArray) = KaonaGrid.set(context, SPEC, items)
  }
  override val spec get() = SPEC
}
