package fr.lucasmoreau.kaona.player

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.widget.RemoteViews

/**
 * « En cours » on the home screen, like the iPhone's widget: the cover, the
 * title, the artist, previous, play/pause, next. KaonaMedia redraws it when the
 * page says what plays; its buttons go to the page as the car's do.
 */
class KaonaWidget : AppWidgetProvider() {
  companion object {
    private const val ACTION_TOGGLE = "fr.lucasmoreau.kaona.player.widget.TOGGLE"
    private const val ACTION_NEXT = "fr.lucasmoreau.kaona.player.widget.NEXT"
    private const val ACTION_PREV = "fr.lucasmoreau.kaona.player.widget.PREV"

    /** Redraws every Kaona widget of the home screen. */
    fun refresh(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val ids = manager.getAppWidgetIds(ComponentName(context, KaonaWidget::class.java))
      if (ids.isNotEmpty()) manager.updateAppWidget(ids, views(context))
    }

    private fun views(context: Context): RemoteViews {
      val v = RemoteViews(context.packageName, R.layout.widget_now)
      v.setTextViewText(R.id.w_title, KaonaMedia.title.ifEmpty { context.getString(R.string.app_name) })
      v.setTextViewText(R.id.w_artist, KaonaMedia.artist)
      val cover = KaonaMedia.cover
      if (cover != null) v.setImageViewBitmap(R.id.w_cover, small(cover)) else v.setImageViewResource(R.id.w_cover, R.drawable.launch_orb)
      v.setImageViewResource(R.id.w_toggle, if (KaonaMedia.playing) R.drawable.ic_w_pause else R.drawable.ic_w_play)
      v.setContentDescription(R.id.w_toggle, context.getString(if (KaonaMedia.playing) R.string.action_pause else R.string.action_play))
      v.setOnClickPendingIntent(R.id.w_toggle, action(context, ACTION_TOGGLE, 1))
      v.setOnClickPendingIntent(R.id.w_next, action(context, ACTION_NEXT, 2))
      v.setOnClickPendingIntent(R.id.w_prev, action(context, ACTION_PREV, 3))
      val open = PendingIntent.getActivity(
        context, 4, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
      )
      v.setOnClickPendingIntent(R.id.w_cover, open)
      v.setOnClickPendingIntent(R.id.w_title, open)
      return v
    }

    private fun action(context: Context, name: String, code: Int) = PendingIntent.getBroadcast(
      context, code, Intent(context, KaonaWidget::class.java).setAction(name),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

    // A widget's views travel to the launcher in one parcel: a small square cover.
    private fun small(b: Bitmap): Bitmap = squareCover(b, 192)
  }

  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    manager.updateAppWidget(ids, views(context))
  }

  override fun onReceive(context: Context, intent: Intent) {
    super.onReceive(context, intent)
    val body = when (intent.action) {
      ACTION_TOGGLE -> "p.toggle()"
      ACTION_NEXT -> "p.next()"
      ACTION_PREV -> "p.prev()"
      else -> return
    }
    if (KaonaMedia.webView != null) {
      KaonaMedia.page(context, body)
    } else {
      // Kaona is not running: the play button opens it and resumes.
      if (intent.action == ACTION_TOGGLE) {
        try {
          context.startActivity(Intent(context, MainActivity::class.java).setAction(MainActivity.ACTION_RESUME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: Exception) { /* Android may refuse from the background: the cover opens the app */ }
      }
    }
  }
}
