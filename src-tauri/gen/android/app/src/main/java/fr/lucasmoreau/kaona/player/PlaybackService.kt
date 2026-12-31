package fr.lucasmoreau.kaona.player

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.os.Build
import android.os.IBinder

/**
 * The playback notification. While music plays it is a foreground service of
 * type mediaPlayback, so Android keeps the app (and its web view) running
 * behind other apps and with the screen off; on pause it leaves the
 * foreground and the notification can be swiped away.
 */
class PlaybackService : Service() {
  companion object {
    private const val CHANNEL = "playback"
    private const val ID = 1
    private const val ACTION_TOGGLE = "fr.lucasmoreau.kaona.player.TOGGLE"
    private const val ACTION_NEXT = "fr.lucasmoreau.kaona.player.NEXT"
    private const val ACTION_PREV = "fr.lucasmoreau.kaona.player.PREV"
    private const val ACTION_LIKE = "fr.lucasmoreau.kaona.player.LIKE_N"
    private const val ACTION_RADIO = "fr.lucasmoreau.kaona.player.RADIO_N"
    private const val EXTRA_FOREGROUND = "foreground"

    private fun channel(context: Context) =
      NotificationChannel(CHANNEL, context.getString(R.string.playback_channel), NotificationManager.IMPORTANCE_LOW).apply {
        description = context.getString(R.string.playback_channel_desc)
        setShowBadge(false)
      }

    /** The channel's name in the language of now, once there is one (Android's settings show it). */
    fun nameChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (manager.getNotificationChannel(CHANNEL) != null) manager.createNotificationChannel(channel(context))
    }

    fun refresh(context: Context) {
      val intent = Intent(context, PlaybackService::class.java)
      try {
        if ((KaonaMedia.playing || KaonaMedia.starting) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          // A service started this way must call startForeground, whatever
          // the state is by the time it runs.
          context.startForegroundService(intent.putExtra(EXTRA_FOREGROUND, true))
        } else {
          context.startService(intent)
        }
      } catch (e: Exception) {
        // Android refuses to start a service from the background in some
        // states; the next update from the page tries again.
      }
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_TOGGLE -> KaonaMedia.run("p.toggle()")
      ACTION_NEXT -> KaonaMedia.run("p.next()")
      ACTION_PREV -> KaonaMedia.run("p.prev()")
      ACTION_RADIO -> KaonaMedia.run("var id = p.state().track; if (id) k.playItem('radio', id)")
      ACTION_LIKE -> {
        KaonaMedia.liked = !KaonaMedia.liked
        KaonaMedia.publish(this)
        KaonaMedia.run("var id = p.state().track; if (id) k.library.toggleLike(id)")
      }
    }
    val notification = build()
    if (KaonaMedia.playing || KaonaMedia.starting || intent?.getBooleanExtra(EXTRA_FOREGROUND, false) == true) {
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
          startForeground(ID, notification)
        }
      } catch (e: Exception) {
        manager().notify(ID, notification)
      }
    }
    if (!KaonaMedia.playing && !KaonaMedia.starting) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        stopForeground(STOP_FOREGROUND_DETACH)
      } else {
        @Suppress("DEPRECATION")
        stopForeground(false)
      }
      manager().notify(ID, notification)
    }
    return START_NOT_STICKY
  }

  // Swiping the app away from the recent apps ends the music with it.
  override fun onTaskRemoved(rootIntent: Intent?) {
    manager().cancel(ID)
    stopSelf()
  }

  override fun onDestroy() {
    manager().cancel(ID)
    super.onDestroy()
  }

  private fun manager() = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  private fun build(): Notification {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager().createNotificationChannel(channel(this))
    }
    val immutable = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    fun action(name: String, code: Int) =
      PendingIntent.getService(this, code, Intent(this, PlaybackService::class.java).setAction(name), immutable)
    val open = PendingIntent.getActivity(
      this, 0,
      Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
      immutable
    )
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL)
    else @Suppress("DEPRECATION") Notification.Builder(this)
    val session = KaonaMedia.session(this)
    session.setSessionActivity(open)
    builder
      .setSmallIcon(R.drawable.ic_stat_kaona)
      .setContentTitle(KaonaMedia.title.ifEmpty { getString(R.string.app_name) })
      .setContentText(KaonaMedia.artist)
      .setLargeIcon(KaonaMedia.cover)
      .setContentIntent(open)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOngoing(KaonaMedia.playing)
      .setShowWhen(false)
      .addAction(Notification.Action.Builder(Icon.createWithResource(this, android.R.drawable.ic_media_previous), getString(R.string.action_prev), action(ACTION_PREV, 1)).build())
      .addAction(
        if (KaonaMedia.playing)
          Notification.Action.Builder(Icon.createWithResource(this, android.R.drawable.ic_media_pause), getString(R.string.action_pause), action(ACTION_TOGGLE, 2)).build()
        else
          Notification.Action.Builder(Icon.createWithResource(this, android.R.drawable.ic_media_play), getString(R.string.action_play), action(ACTION_TOGGLE, 2)).build()
      )
      .addAction(Notification.Action.Builder(Icon.createWithResource(this, android.R.drawable.ic_media_next), getString(R.string.action_next), action(ACTION_NEXT, 3)).build())
      // ♥: before Android 13 the notification's own buttons (after, the media session's custom action).
      .addAction(Notification.Action.Builder(Icon.createWithResource(this, if (KaonaMedia.liked) R.drawable.ic_like_on else R.drawable.ic_like_off), getString(if (KaonaMedia.liked) R.string.action_unlike else R.string.action_like), action(ACTION_LIKE, 4)).build())
      .addAction(Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_radio), getString(R.string.action_radio), action(ACTION_RADIO, 5)).build())
      .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2))
    return builder.build()
  }
}
