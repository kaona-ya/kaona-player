package fr.lucasmoreau.kaona.player

import android.content.ComponentName
import android.content.Context
import android.graphics.drawable.Icon
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/**
 * « Radio de ce titre » in the Quick Settings, like the iPhone's control of
 * the same name (KaonaTrackRadioControl): the radio of the song now
 * (playItem 'radio', radio.js), without opening Kaona. Greyed out when
 * nothing is loaded.
 */
class KaonaRadioTile : TileService() {
  companion object {
    fun refresh(context: Context) {
      try { requestListeningState(context, ComponentName(context, KaonaRadioTile::class.java)) } catch (e: Exception) { /* no tile added */ }
    }
  }

  override fun onStartListening() {
    val tile = qsTile ?: return
    tile.icon = Icon.createWithResource(this, R.drawable.ic_radio)
    tile.label = getString(R.string.action_radio)
    val ready = KaonaMedia.webView != null && KaonaMedia.title.isNotEmpty()
    tile.state = if (ready) Tile.STATE_INACTIVE else Tile.STATE_UNAVAILABLE
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) tile.subtitle = KaonaMedia.title.ifEmpty { null }
    tile.updateTile()
  }

  override fun onClick() {
    if (KaonaMedia.webView == null || KaonaMedia.title.isEmpty()) return
    KaonaMedia.wake(this)
    KaonaMedia.run("var id = p.state().track; if (id) k.playItem('radio', id)")
  }
}
