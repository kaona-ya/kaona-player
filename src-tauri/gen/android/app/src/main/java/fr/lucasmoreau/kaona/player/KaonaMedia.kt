package fr.lucasmoreau.kaona.player

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * What plays, for Android: the media session (lock screen, headset buttons,
 * Bluetooth, Android Auto's notification controls) and the foreground service
 * that keeps the app alive while music plays behind another app.
 *
 * The page tells it the track through the `widget_update` command (the same
 * one that feeds the iPhone widget, src-tauri/src/widget.rs → KaonaPlugin);
 * the buttons call the player back in the page (window.kaona.player), as the
 * iPhone's Siri commands do (gen/apple/Shared/PlaybackIntents.swift).
 */
object KaonaMedia {
  var webView: WebView? = null
  var title = ""
  var artist = ""
  var liked = false // the song now is a favourite (♥ on the lock screen, the car)
  const val ACTION_LIKE = "fr.lucasmoreau.kaona.player.LIKE"
  const val ACTION_RADIO = "fr.lucasmoreau.kaona.player.RADIO"
  var playing = false
  // A play request is on its way to the page (KaonaMedia.wake): the service
  // stays in the foreground meanwhile.
  var starting = false
  private val stopStarting = Runnable { starting = false }
  var cover: Bitmap? = null
  private var coverUrl = ""
  private var session: MediaSession? = null
  private val main = Handler(Looper.getMainLooper())

  fun session(context: Context): MediaSession {
    session?.let { return it }
    val context = context.applicationContext
    val s = MediaSession(context.applicationContext, "Kaona")
    s.setCallback(object : MediaSession.Callback() {
      override fun onPlay() { wake(context); run("p.toggle()", onlyIfPaused = true) }
      override fun onPause() = run("p.pause()")
      override fun onSkipToNext() = run("p.next()")
      override fun onSkipToPrevious() = run("p.prev()")
      override fun onStop() = run("p.pause()")
      override fun onSeekTo(pos: Long) = run("p.seek(${pos / 1000.0})")
      // ♥ (lock screen, notification, Android Auto): the page's like, shown at once.
      override fun onCustomAction(action: String, extras: Bundle?) {
        // The radio of the song now (playItem 'radio', radio.js).
        if (action == ACTION_RADIO) { wake(context); run("var id = p.state().track; if (id) k.playItem('radio', id)"); return }
        if (action != ACTION_LIKE) return
        liked = !liked
        publish(context)
        run("var id = p.state().track; if (id) k.library.toggleLike(id)")
      }
      // Android Auto: an item of its lists (KaonaBrowserService), or what was
      // said to « Ok Google » (empty: play something, the favourites).
      override fun onPlayFromMediaId(mediaId: String?, extras: Bundle?) {
        val (kind, id) = (mediaId ?: return).split(":", limit = 2).let { it[0] to it.getOrElse(1) { "" } }
        play(context, "k.playItem(${js(kind)}, ${js(id)})")
      }
      override fun onPlayFromSearch(query: String?, extras: Bundle?) {
        val q = query?.trim().orEmpty()
        play(context, if (q.isEmpty()) "k.playItem('liked', '')" else "k.playQuery(${js(q)})")
      }
    })
    s.isActive = true
    session = s
    return s
  }

  /**
   * Casting, the volume keys and the lock screen's slider move the Cast
   * device's volume (KaonaCast); back on the phone, its own.
   */
  fun remoteVolume(context: Context, on: Boolean) {
    main.post {
      val s = session(context)
      if (!on) {
        s.setPlaybackToLocal(android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_MEDIA).setContentType(android.media.AudioAttributes.CONTENT_TYPE_MUSIC).build())
        return@post
      }
      val steps = 20
      s.setPlaybackToRemote(object : android.media.VolumeProvider(VOLUME_CONTROL_ABSOLUTE, steps, (KaonaCast.volume() * steps).toInt()) {
        override fun onAdjustVolume(direction: Int) {
          KaonaCast.volumeBy(direction / steps.toDouble())
          currentVolume = (KaonaCast.volume() * steps).toInt()
        }
        override fun onSetVolumeTo(volume: Int) {
          KaonaCast.volumeBy(volume / steps.toDouble() - KaonaCast.volume())
          currentVolume = volume
        }
      })
    }
  }

  /** The page's word: a new track, play or pause. Runs on the main thread. */
  fun update(context: Context, title: String, artist: String, coverUrl: String, playing: Boolean, liked: Boolean = this.liked) {
    if (playing) { starting = false; main.removeCallbacks(stopStarting) }
    this.title = title
    this.artist = artist
    this.liked = liked
    this.playing = playing
    if (coverUrl != this.coverUrl) {
      this.coverUrl = coverUrl
      cover = null
      if (coverUrl.isNotEmpty()) loadCover(context.applicationContext, coverUrl)
    }
    publish(context)
  }

  fun publish(context: Context) {
    val s = session(context)
    val meta = MediaMetadata.Builder()
      .putString(MediaMetadata.METADATA_KEY_TITLE, title)
      .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
    cover?.let { meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it) }
    // Where the song is (the native player's): the lock screen draws its bar
    // and lets it be dragged.
    val (position, duration) = KaonaAudio.progress()
    if (duration > 0) meta.putLong(MediaMetadata.METADATA_KEY_DURATION, duration)
    s.setMetadata(meta.build())
    s.setPlaybackState(
      PlaybackState.Builder()
        .setActions(
          PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
            PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_STOP or
            PlaybackState.ACTION_PLAY_FROM_MEDIA_ID or PlaybackState.ACTION_PLAY_FROM_SEARCH or PlaybackState.ACTION_SEEK_TO
        )
        .addCustomAction(
          PlaybackState.CustomAction.Builder(
            ACTION_LIKE,
            context.getString(if (liked) R.string.action_unlike else R.string.action_like),
            if (liked) R.drawable.ic_like_on else R.drawable.ic_like_off
          ).build()
        )
        .addCustomAction(PlaybackState.CustomAction.Builder(ACTION_RADIO, context.getString(R.string.action_radio), R.drawable.ic_radio).build())
        .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, if (position >= 0) position else PlaybackState.PLAYBACK_POSITION_UNKNOWN, if (playing) KaonaAudio.speed() else 0f)
        .build()
    )
    if (title.isEmpty() && !playing) {
      context.stopService(Intent(context, PlaybackService::class.java))
    } else {
      PlaybackService.refresh(context)
    }
    // The home screen widget and the Quick Settings tile follow.
    KaonaWidget.refresh(context)
    KaonaTile.refresh(context)
    KaonaRadioTile.refresh(context)
  }

  // Calls that came before the page (a shortcut, the assistant, the widget
  // launched the app): they run at the page's first word (KaonaPlugin.update),
  // not when the web view exists, which is before the page is loaded.
  private val waiting = mutableListOf<String>()
  private var pageUp = false

  fun attach(web: WebView) {
    webView = web
    pageUp = false
  }

  fun pageReady() {
    if (pageUp) return
    pageUp = true
    val web = webView ?: return
    val queued = waiting.toList()
    waiting.clear()
    main.post { for (js in queued) web.evaluateJavascript(js, null) }
  }

  /** Something asked of the page from outside it (car, widget, tile, shortcut, assistant). */
  fun page(context: Context, body: String, onlyIfPaused: Boolean = false) {
    wake(context)
    run(body, onlyIfPaused)
  }

  /** Runs a call on the player (p) or the page (k, window.kaona) once the page is up (it may still be starting). */
  fun run(body: String, onlyIfPaused: Boolean = false) {
    val call = if (onlyIfPaused) "if (!p.state().playing) $body" else body
    // Up to thirty seconds: a cold start loads the library first.
    val js = "(function go(n) { var k = window.kaona, p = k && k.player; " +
      "if (p && k.library) { $call } else if (n < 120) { setTimeout(function () { go(n + 1); }, 250); } })(0)"
    main.post {
      val web = webView
      if (web == null || !pageUp) { waiting += js; android.util.Log.i("Kaona", "en attente de la page : $body"); return@post }
      // Android paused the web view when the app left the screen while
      // nothing played (MainActivity.onPause): wake it, or a request from the
      // car, the notification or a headset waits there.
      web.onResume()
      android.util.Log.i("Kaona", "commande : $body")
      web.evaluateJavascript(js, null)
    }
  }

  // A request from the car. The music lives in the app's page: without it
  // (Kaona Player not opened since the phone started), the car says so.
  // A play request from the car, the notification or a headset, the phone
  // locked in a pocket: Android cuts the network of an app in the background
  // that plays nothing, and the page would wait for its server forever. The
  // media session lets the app go to the foreground right now (the request
  // itself allows it): the playback service does, for twenty seconds or until
  // the page says what plays.
  fun wake(context: Context) {
    starting = true
    PlaybackService.refresh(context)
    main.removeCallbacks(stopStarting)
    main.postDelayed({ stopStarting.run(); PlaybackService.refresh(context) }, 20000)
  }

  private fun play(context: Context, body: String) {
    if (webView != null) wake(context)
    if (webView == null) {
      android.util.Log.i("Kaona", "voiture : pas de page pour $body")
      session(context).setPlaybackState(
        PlaybackState.Builder()
          .setState(PlaybackState.STATE_ERROR, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 0f)
          .setErrorMessage(context.getString(R.string.auto_open_app))
          .build()
      )
      return
    }
    run(body)
  }

  private fun js(s: String) = org.json.JSONObject.quote(s)

  // ----- Android Auto's lists ---------------------------------------------------------
  // The page sends them (ios-bridge.js, "auto"); they are kept on the phone so
  // the car can list them before the page is up again.
  private const val PREFS = "kaona_auto"
  private var tree: org.json.JSONObject? = null
  var onTreeChanged: (() -> Unit)? = null

  fun setAutoTree(context: Context, json: String) {
    tree = try { org.json.JSONObject(json) } catch (e: Exception) { return }
    context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("tree", json).apply()
    onTreeChanged?.invoke()
  }

  fun autoTree(context: Context): org.json.JSONObject {
    tree?.let { return it }
    val saved = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("tree", null)
    return (try { saved?.let { org.json.JSONObject(it) } } catch (e: Exception) { null } ?: org.json.JSONObject()).also { tree = it }
  }

  fun release(context: Context) {
    KaonaAudio.release()
    context.stopService(Intent(context, PlaybackService::class.java))
    session?.release()
    session = null
  }

  // The cover the page shows: a server's image over http(s), or a local
  // file's cover served by the asset protocol (http://asset.localhost/<path>).
  private fun loadCover(context: Context, url: String) {
    thread(name = "kaona-cover") {
      val bitmap = try {
        val asset = Regex("^(?:asset://localhost/|https?://asset\\.localhost/)(.+)$").find(url)
        if (asset != null) {
          BitmapFactory.decodeFile(File(Uri.decode(asset.groupValues[1])).path)
        } else if (url.startsWith("http://") || url.startsWith("https://")) {
          val conn = URL(url).openConnection() as HttpURLConnection
          conn.connectTimeout = 8000
          conn.readTimeout = 8000
          conn.inputStream.use { BitmapFactory.decodeStream(it) }
        } else null
      } catch (e: Exception) {
        null
      }
      main.post {
        if (url == coverUrl && bitmap != null) {
          cover = bitmap
          publish(context)
        }
      }
    }
  }
}
