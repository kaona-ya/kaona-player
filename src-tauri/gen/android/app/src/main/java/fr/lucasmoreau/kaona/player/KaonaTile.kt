package fr.lucasmoreau.kaona.player

import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/**
 * A tile of the Quick Settings, like the iPhone's Control Center button:
 * play/pause, the title under it. Without Kaona running, it opens the app and
 * resumes.
 */
class KaonaTile : TileService() {
  companion object {
    /** Asks Android to redraw the tile (KaonaMedia, when what plays changes). */
    fun refresh(context: Context) {
      try { requestListeningState(context, ComponentName(context, KaonaTile::class.java)) } catch (e: Exception) { /* no tile added */ }
    }
  }

  override fun onStartListening() {
    val tile = qsTile ?: return
    tile.icon = Icon.createWithResource(this, R.drawable.ic_stat_kaona)
    tile.label = getString(R.string.tile_label)
    tile.state = if (KaonaMedia.playing) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) tile.subtitle = KaonaMedia.title.ifEmpty { null }
    tile.updateTile()
  }

  override fun onClick() {
    if (KaonaMedia.webView != null) {
      KaonaMedia.page(this, "p.toggle()")
      return
    }
    val intent = Intent(this, MainActivity::class.java).setAction(MainActivity.ACTION_RESUME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    if (Build.VERSION.SDK_INT >= 34) {
      startActivityAndCollapse(PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE))
    } else {
      @Suppress("DEPRECATION")
      startActivityAndCollapse(intent)
    }
  }
}
