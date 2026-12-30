package fr.lucasmoreau.kaona.player

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * Albums and playlists from the home screen, as Siri and Shortcuts give them
 * on the iPhone (the "catalog" message there):
 *  - a long press on the icon offers the first pinned playlist and the latest
 *    thing played, after the fixed shortcuts (res/xml/shortcuts.xml);
 *  - « Ajouter à l'écran d'accueil » (pin-shortcut, home-shortcut.js) puts an
 *    icon of its own there, with its cover, after Android's confirmation.
 * A touch plays it through window.kaona.playItem (MainActivity.ACTION_PLAY_ITEM).
 */
object KaonaShortcuts {
  private const val SIDE = 216 // an adaptive icon's 108 dp, at 2x
  private val main = Handler(Looper.getMainLooper())
  @Volatile private var lastSig = ""

  private fun play(context: Context, kind: String, id: String): Intent =
    Intent(context, MainActivity::class.java)
      .setAction(MainActivity.ACTION_PLAY_ITEM)
      .putExtra("kind", kind)
      .putExtra("id", id)
      .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)

  private fun icon(title: String, cover: Bitmap?): Icon =
    Icon.createWithAdaptiveBitmap(cover ?: initialTile(title))

  // No cover: the first letter on Kaona's violet, centred, since the
  // launcher's mask keeps only the middle of an adaptive icon.
  private fun initialTile(title: String): Bitmap {
    val b = Bitmap.createBitmap(SIDE, SIDE, Bitmap.Config.ARGB_8888)
    val c = android.graphics.Canvas(b)
    c.drawRect(0f, 0f, SIDE.toFloat(), SIDE.toFloat(), android.graphics.Paint().apply {
      shader = android.graphics.LinearGradient(0f, 0f, SIDE.toFloat(), SIDE.toFloat(), 0xFF6B4FA8.toInt(), 0xFF2B2F45.toInt(), android.graphics.Shader.TileMode.CLAMP)
    })
    val letter = title.trim().firstOrNull()?.uppercase() ?: "K"
    val text = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
      color = 0xFFFFFFFF.toInt(); textSize = SIDE * 0.34f; typeface = android.graphics.Typeface.DEFAULT_BOLD; textAlign = android.graphics.Paint.Align.CENTER
    }
    c.drawText(letter, SIDE / 2f, SIDE / 2f - (text.descent() + text.ascent()) / 2f, text)
    return b
  }

  private fun shortcut(context: Context, key: String, it: JSONObject, cover: Bitmap?): ShortcutInfo {
    val title = it.optString("title").ifEmpty { "Kaolu Player" }
    val sub = it.optString("sub")
    return ShortcutInfo.Builder(context, key)
      .setShortLabel(title.take(24))
      .setLongLabel((if (sub.isEmpty()) title else "$title · $sub").take(48))
      .setIcon(icon(title, cover))
      .setIntent(play(context, it.optString("kind"), it.optString("id")))
      .build()
  }

  /** The icon's long press: the first pinned playlist, then the latest thing played. */
  fun publish(context: Context) {
    val app = context.applicationContext
    val picked = mutableListOf<JSONObject>()
    KaonaGrid.items(app, KaonaPinned.SPEC).firstOrNull()?.let { picked.add(it) }
    KaonaGrid.items(app, KaonaRecents.SPEC)
      .firstOrNull { r -> picked.none { it.optString("kind") == r.optString("kind") && it.optString("id") == r.optString("id") } }
      ?.let { picked.add(it) }
    val sig = picked.joinToString("|") { it.optString("kind") + ":" + it.optString("id") + ":" + it.optString("cover") + ":" + it.optString("title") }
    if (sig == lastSig) return
    lastSig = sig
    thread(name = "kaona-shortcuts") {
      val list = picked.mapIndexed { i, it ->
        val url = it.optString("cover")
        shortcut(app, "dyn$i", it, if (url.isEmpty()) null else fetchCover(url, SIDE))
      }
      try {
        val sm = app.getSystemService(ShortcutManager::class.java) ?: return@thread
        // The fixed shortcuts take their places first.
        sm.dynamicShortcuts = list.take(maxOf(0, sm.maxShortcutCountPerActivity - 3))
      } catch (e: Exception) {
        android.util.Log.w("Kaona", "raccourcis : ${e.message}")
      }
    }
  }

  /** « Ajouter à l'écran d'accueil »: Android asks the user, then places it. */
  fun pin(context: Context, args: JSONObject) {
    val app = context.applicationContext
    val kind = args.optString("kind")
    val id = args.optString("id")
    if (kind.isEmpty() || id.isEmpty()) return
    thread(name = "kaona-pin-shortcut") {
      val url = args.optString("cover")
      val info = shortcut(app, "pin:$kind:$id", args, if (url.isEmpty()) null else fetchCover(url, SIDE))
      main.post {
        try {
          val sm = app.getSystemService(ShortcutManager::class.java)
          if (sm == null || !sm.isRequestPinShortcutSupported) {
            android.widget.Toast.makeText(app, R.string.sc_pin_unsupported, android.widget.Toast.LENGTH_LONG).show()
            return@post
          }
          // Already there (same id): its name and cover are brought up to date.
          if (sm.pinnedShortcuts.any { it.id == info.id }) sm.updateShortcuts(listOf(info))
          else sm.requestPinShortcut(info, null)
        } catch (e: Exception) {
          android.util.Log.w("Kaona", "raccourci épinglé : ${e.message}")
        }
      }
    }
  }
}
