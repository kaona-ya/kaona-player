package fr.lucasmoreau.kaona.player

import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.media.MediaDescription
import android.media.browse.MediaBrowser.MediaItem
import android.os.Bundle
import android.os.Process
import android.service.media.MediaBrowserService
import org.json.JSONArray

/**
 * What Android Auto (and any other media browser: a watch, Google Assistant)
 * sees of Kaona: the media session of KaonaMedia, and lists to pick from in
 * the car, sent by the page (ios-bridge.js, "auto"):
 *
 *   Récents · Favoris · Playlists · Artistes · Albums
 *
 * An item's id is "kind:id"; picking it calls window.kaona.playItem(kind, id)
 * in the page (KaonaMedia.onPlayFromMediaId), as the iPhone's widgets and Siri
 * do; « Ok Google, mets … sur Kaona Player » arrives as a search
 * (KaonaMedia.onPlayFromSearch → window.kaona.playQuery). Kaona's music lives in that page: the app must have been opened on the
 * phone since it started (the playback service keeps it alive afterwards).
 */
class KaonaBrowserService : MediaBrowserService() {
  companion object {
    private const val ROOT = "root"
    private const val RECENT = "recent"
    private const val PLAYLISTS = "playlists"
    private const val ARTISTS = "artists"
    private const val ALBUMS = "albums"
    private const val PINNED = "pinned"

    // Android Auto's display hints: lists of rows.
    private const val STYLE_SUPPORTED = "android.media.browse.CONTENT_STYLE_SUPPORTED"
    private const val STYLE_BROWSABLE = "android.media.browse.CONTENT_STYLE_BROWSABLE_HINT"
    private const val STYLE_PLAYABLE = "android.media.browse.CONTENT_STYLE_PLAYABLE_HINT"
    private const val STYLE_LIST = 1
  }

  override fun onCreate() {
    super.onCreate()
    sessionToken = KaonaMedia.session(this).sessionToken
    KaonaMedia.onTreeChanged = {
      for (id in listOf(ROOT, RECENT, PINNED, PLAYLISTS, ARTISTS, ALBUMS)) notifyChildrenChanged(id)
    }
  }

  override fun onDestroy() {
    KaonaMedia.onTreeChanged = null
    super.onDestroy()
  }

  // Only Kaona, the system and the known media clients (MediaCallers): anyone else gets no
  // root, so neither the lists nor the session's token.
  override fun onGetRoot(clientPackageName: String, clientUid: Int, rootHints: Bundle?): BrowserRoot? {
    if (!callerAllowed(clientPackageName, clientUid)) return null
    val extras = Bundle().apply {
      putBoolean(STYLE_SUPPORTED, true)
      putInt(STYLE_BROWSABLE, STYLE_LIST)
      putInt(STYLE_PLAYABLE, STYLE_LIST)
    }
    return BrowserRoot(ROOT, extras)
  }

  private fun callerAllowed(pkg: String, uid: Int): Boolean {
    val pm = packageManager
    val owns = try { pm.getPackagesForUid(uid)?.contains(pkg) == true } catch (e: Exception) { false }
    val info = try { pm.getApplicationInfo(pkg, 0) } catch (e: Exception) { null }
    val system = info != null && (info.flags and ApplicationInfo.FLAG_SYSTEM) != 0
    val control = try { pm.checkPermission("android.permission.MEDIA_CONTENT_CONTROL", pkg) == PackageManager.PERMISSION_GRANTED } catch (e: Exception) { false }
    val ok = MediaCallers.allowed(uid, Process.myUid(), pkg, owns, system, control)
    // A client that sees nothing (an Android Auto from the store, a watch): its name in logcat, to be added if wanted.
    if (!ok) android.util.Log.i("KaonaBrowser", "refusé : $pkg (uid $uid, système $system, possède $owns)")
    return ok
  }

  override fun onLoadChildren(parentId: String, result: Result<MutableList<MediaItem>>) {
    val tree = KaonaMedia.autoTree(this)
    val items = when (parentId) {
      ROOT -> mutableListOf<MediaItem>().apply {
        add(folder(RECENT, getString(R.string.auto_recent), STYLE_LIST))
        add(playable("liked:", getString(R.string.auto_liked), resources.getQuantityString(R.plurals.auto_tracks, tree.optInt("liked"), tree.optInt("liked"))))
        // The day's mixes, one touch each; the pinned playlists when there are some.
        addAll(items(tree.optJSONArray("mixes")))
        if ((tree.optJSONArray(PINNED)?.length() ?: 0) > 0) add(folder(PINNED, getString(R.string.auto_pinned), STYLE_LIST))
        add(folder(PLAYLISTS, getString(R.string.auto_playlists), STYLE_LIST))
        add(folder(ARTISTS, getString(R.string.auto_artists), STYLE_LIST))
        // A list: a grid without covers shows a warning sign in each cell.
        add(folder(ALBUMS, getString(R.string.auto_albums), STYLE_LIST))
      }
      RECENT, PINNED, PLAYLISTS, ARTISTS, ALBUMS -> items(tree.optJSONArray(parentId))
      else -> mutableListOf()
    }
    result.sendResult(items)
  }

  private fun items(list: JSONArray?): MutableList<MediaItem> {
    val out = mutableListOf<MediaItem>()
    if (list == null) return out
    for (i in 0 until list.length()) {
      val it = list.optJSONObject(i) ?: continue
      val kind = it.optString("kind")
      if (kind.isEmpty()) continue
      out += playable(kind + ":" + it.optString("id"), it.optString("title"), it.optString("sub"))
    }
    return out
  }

  private fun folder(id: String, title: String, style: Int): MediaItem {
    val extras = Bundle().apply { putInt(STYLE_PLAYABLE, style) }
    return MediaItem(MediaDescription.Builder().setMediaId(id).setTitle(title).setExtras(extras).build(), MediaItem.FLAG_BROWSABLE)
  }

  private fun playable(id: String, title: String, sub: String): MediaItem =
    MediaItem(MediaDescription.Builder().setMediaId(id).setTitle(title).setSubtitle(sub).build(), MediaItem.FLAG_PLAYABLE)
}
