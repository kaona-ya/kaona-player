package fr.lucasmoreau.kaona.player

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * The sound of Kaona on Android: an ExoPlayer in the app's process, driven by
 * the page through the stand-in of its <audio> element (src/hosts/native-audio.js,
 * then the `native_audio` command, android.rs, KaonaPlugin.audio).
 *
 * The page's own <audio> would do, until the phone is locked: a hidden
 * WebView (Chromium 155 on Lucas's Galaxy S24+) then refuses to start a new
 * source, so the next track, a choice in Android Auto or a headset's "next"
 * stayed silent. ExoPlayer plays whatever the page shows or not, holds audio
 * focus, pauses when the headphones are pulled and keeps the Wi-Fi awake.
 *
 * Its events go back to the page as the element's own (playing, pause, ended,
 * timeupdate…), with the position and duration, through window.__kaonaAudio.
 *
 * Casting (KaonaCast.kt), a CastPlayer takes the ExoPlayer's place: the same
 * Player commands and events, the sound on the Chromecast.
 *
 * The next songs come ahead (src/app/native-queue.js, the « queue » command, as
 * for the iPhone): the one after the current waits in the player's list, so it
 * starts without a gap, on the phone or on the TV, and the page follows when
 * the player moves on by itself (the « track » event, native-audio.js adopt).
 *
 * A crossfade (« audio:crossfade », crossfade.js): seconds before the end, a
 * second ExoPlayer starts the next song and rises while the first one fades
 * the end of its song out; then the second one is the player.
 */
object KaonaAudio {
  private val main = Handler(Looper.getMainLooper())
  private var local: ExoPlayer? = null
  private var player: Player? = null // the one that sounds: the ExoPlayer, or the CastPlayer
  private var castListened: Player? = null
  private var src = ""
  private var meta = JSONObject() // title, artist, album, cover of the source (for the TV)
  private var metaSent = false
  // HTTP headers the source wants (SoundCloud's API: its token), for its host
  // only, for that load only (native-audio.js setNextHeaders).
  private var headers: Map<String, String> = emptyMap()
  private var headersHost: String? = null
  // The songs after the current one, in order (native-queue.js).
  private class Song(val src: String, val trackId: String, val meta: JSONObject)
  private var upcoming = mutableListOf<Song>()
  // The crossfade: its length, the page's volume (fades multiply it), the
  // player fading the old song out, and the song already handed over.
  private var xfadeMs = 0L
  private var pageVolume = 1f
  private var outgoing: ExoPlayer? = null
  private var crossedFrom = ""

  private val tick = object : Runnable {
    override fun run() {
      val p = player ?: return
      if (p.isPlaying) {
        emit("timeupdate")
        crossfadeIfDue()
        main.postDelayed(this, 500)
      }
    }
  }

  private val musicAttributes = AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build()

  // Each player has its own sink with the effects' processor (KaonaFx.kt).
  @androidx.annotation.OptIn(markerClass = [UnstableApi::class])
  private fun newExo(context: Context): ExoPlayer =
    ExoPlayer.Builder(context.applicationContext)
      .setRenderersFactory(KaonaFx.renderers(context))
      .setMediaSourceFactory(DefaultMediaSourceFactory(dataSources(context))).build().also {
      it.playbackParameters = KaonaFx.params()
      it.setAudioAttributes(musicAttributes, /* handleAudioFocus = */ true)
      it.setHandleAudioBecomingNoisy(true)
      it.setWakeMode(C.WAKE_MODE_NETWORK)
      it.addListener(listenerFor(it))
      it.addAnalyticsListener(KaonaOutput.listener(context) { player === it })
    }

  private fun player(context: Context): Player {
    player?.let { return it }
    val p = local ?: newExo(context).also { local = it }
    player = p
    return p
  }

  // ----- crossfade ------------------------------------------------------------------

  // Seconds before the end of a song long enough, with a next song waiting,
  // on the phone (not a Cast device), not twice for the same song.
  private fun crossfadeIfDue() {
    val old = local ?: return
    val context = appContext ?: return
    if (xfadeMs <= 0 || player !== old || outgoing != null || crossedFrom == src) return
    // In real time (KaonaFx's speed): slowed or stretched, the song's last
    // seconds last longer, and the fade must not cut them off.
    val speed = old.playbackParameters.speed.coerceAtLeast(0.01f)
    val d = old.duration
    if (d == C.TIME_UNSET || d / speed < xfadeMs * 2 + 10_000) return
    val left = ((d - old.currentPosition) / speed).toLong()
    if (left > xfadeMs + 250 || left < 1500) return
    val next = upcoming.firstOrNull() ?: return
    if (next.src == src) return // the same song again (repeat one)
    crossedFrom = next.src

    // The new player starts the next song in silence; the old one gives up
    // audio focus to it (two requests of the app: the first would pause).
    val incoming = newExo(context)
    incoming.volume = 0f
    old.setAudioAttributes(musicAttributes, /* handleAudioFocus = */ false)
    if (old.currentMediaItemIndex + 1 < old.mediaItemCount) old.removeMediaItems(old.currentMediaItemIndex + 1, old.mediaItemCount)
    outgoing = old
    local = incoming
    player = incoming
    upcoming.removeAt(0)
    src = next.src
    meta = next.meta
    headers = emptyMap()
    headersHost = null
    metaSent = false
    incoming.setMediaItem(item(context, next.src, next.meta))
    incoming.prepare()
    incoming.playWhenReady = true
    queueNext(incoming)
    KaonaEq.reattach(incoming.audioSessionId)
    emit(JSONObject().put("trackId", next.trackId), "track")
    KaonaOutput.song(next.src, next.trackId)
    android.util.Log.i("Kaona", "audio natif : fondu enchaîné vers ${next.optTitle()} (${xfadeMs / 1000} s)")

    // One rises, the other falls, over the crossfade's length.
    val from = old.volume
    val t0 = android.os.SystemClock.elapsedRealtime()
    main.post(object : Runnable {
      override fun run() {
        val k = ((android.os.SystemClock.elapsedRealtime() - t0).toFloat() / xfadeMs).coerceIn(0f, 1f)
        if (player === incoming) incoming.volume = pageVolume * k
        old.volume = from * (1 - k)
        if (k < 1f && outgoing === old) { main.postDelayed(this, 50); return }
        if (outgoing === old) outgoing = null
        old.release()
        if (player === incoming) incoming.volume = pageVolume
      }
    })
  }

  // The crossfade cut short (a new song, a pause, a seek, Cast): the old song stops now.
  private fun stopOutgoing() {
    val o = outgoing ?: return
    outgoing = null
    o.release()
    local?.let { if (player === it) it.volume = pageVolume }
  }

  // The page hears the player that sounds, not the other one.
  private fun listenerFor(owner: Player) = object : Player.Listener {
      override fun onPlaybackStateChanged(state: Int) {
        if (owner !== player) return
        when (state) {
          Player.STATE_BUFFERING -> emit("waiting")
          Player.STATE_READY -> if (!metaSent) {
            metaSent = true
            tellPosition()
            emit("loadedmetadata", "durationchange", "canplay")
          } else emit("canplay")
          Player.STATE_ENDED -> emit("pause", "ended")
        }
      }

      override fun onIsPlayingChanged(isPlaying: Boolean) {
        if (owner !== player) return
        tellPosition()
        if (isPlaying) {
          emit("playing")
          main.removeCallbacks(tick)
          main.postDelayed(tick, 500)
        } else {
          main.removeCallbacks(tick)
        }
      }

      // Paused by Android (audio focus lost, headphones pulled): the page
      // hears it as the element pausing. Its own play/pause it fires itself.
      override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
        if (owner !== player) return
        if (reason == Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST) return
        if (reason == Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM) return
        emit(if (playWhenReady) "play" else "pause")
      }

      // The player went on to the waiting song by itself: the page follows.
      override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
        if (owner !== player) return
        if (reason != Player.MEDIA_ITEM_TRANSITION_REASON_AUTO && reason != Player.MEDIA_ITEM_TRANSITION_REASON_SEEK) return
        val next = mediaItem?.mediaId ?: return
        if (next == src) return
        val k = upcoming.indexOfFirst { it.src == next }
        val song = if (k >= 0) upcoming[k] else null
        if (k >= 0) repeat(k + 1) { upcoming.removeAt(0) }
        src = next
        meta = song?.meta ?: JSONObject()
        headers = emptyMap()
        headersHost = null
        metaSent = owner.playbackState == Player.STATE_READY
        emit(JSONObject().put("trackId", song?.trackId ?: ""), "track")
        KaonaOutput.song(next, song?.trackId ?: "")
        android.util.Log.i("Kaona", "audio natif : titre suivant sans blanc (${song?.optTitle() ?: "?"})")
        // Once the page has moved to it (adopt), it hears the song as loaded.
        main.postDelayed({
          if (src != next || player !== owner) return@postDelayed
          if (owner.playbackState == Player.STATE_READY) emit("loadedmetadata", "durationchange", "canplay")
          if (owner.isPlaying) emit("playing")
        }, 400)
        main.post { queueNext(owner) }
      }

      override fun onPositionDiscontinuity(old: Player.PositionInfo, new: Player.PositionInfo, reason: Int) {
        if (owner !== player) return
        if (reason == Player.DISCONTINUITY_REASON_SEEK) { emit("seeked", "timeupdate"); tellPosition() }
      }

      override fun onPlayerError(error: PlaybackException) {
        if (owner !== player) return
        android.util.Log.i("Kaona", "audio natif : erreur ${error.errorCodeName} sur ${LogText.short(src)}")
        val code = when (error.errorCode) {
          PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
          PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT -> 2 // MEDIA_ERR_NETWORK
          PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED,
          PlaybackException.ERROR_CODE_DECODING_FAILED -> 3 // MEDIA_ERR_DECODE
          else -> 4 // MEDIA_ERR_SRC_NOT_SUPPORTED
        }
        emit(JSONObject().put("error", code), "error")
      }
  }

  /** A Cast session started: the source goes on where it was, on the Cast device. */
  fun useCast(context: Context, cast: Player) {
    main.post {
      stopOutgoing()
      if (player === cast) return@post
      if (castListened !== cast) { cast.addListener(listenerFor(cast)); castListened = cast }
      move(context, cast, keepPlaying = true)
    }
  }

  /** The Cast session ended: back on the phone, paused where the Cast device was. */
  fun useLocal(context: Context) {
    main.post {
      val p = local ?: run { player = null; player(context) }
      if (player === p) return@post
      move(context, p, keepPlaying = false)
    }
  }

  private fun Song.optTitle() = meta.optString("title")

  /** Position and duration now, in ms (KaonaMedia: the lock screen's bar); -1 unknown. */
  fun progress(): Pair<Long, Long> {
    val p = player ?: return -1L to -1L
    val d = p.duration
    return p.currentPosition to (if (d == C.TIME_UNSET) -1L else d)
  }

  /** The speed the song moves at (the lock screen's bar): KaonaFx's on the phone, 1 on a Cast device. */
  fun speed(): Float = player?.playbackParameters?.speed ?: 1f

  // The lock screen's bar moves by itself from the last position: told again
  // when it jumps (play, pause, seek, the next song).
  private fun tellPosition() {
    val ctx = appContext ?: return
    if (KaonaMedia.title.isNotEmpty()) KaonaMedia.publish(ctx)
  }

  private var appContext: Context? = null

  // The player's list: the current song, then the one that waits. Songs before
  // the current one go; the waiting one follows native-queue.js.
  private fun queueNext(p: Player) {
    val context = appContext ?: return
    if (p.mediaItemCount == 0) return
    val idx = p.currentMediaItemIndex
    if (p.getMediaItemAt(idx).mediaId != src) return
    if (idx + 1 < p.mediaItemCount) p.removeMediaItems(idx + 1, p.mediaItemCount)
    if (idx > 0) p.removeMediaItems(0, idx)
    val next = upcoming.firstOrNull() ?: return
    if (next.src == src) return
    p.addMediaItem(item(context, next.src, next.meta))
  }

  private fun move(context: Context, next: Player, keepPlaying: Boolean) {
    val prev = player
    val at = prev?.currentPosition ?: 0L
    val playing = prev?.playWhenReady ?: false
    prev?.let { it.playWhenReady = false; it.stop(); it.clearMediaItems() }
    player = next
    main.removeCallbacks(tick)
    if (src.isNotEmpty()) {
      metaSent = false
      next.setMediaItem(item(context, src), at)
      next.prepare()
      next.playWhenReady = playing && keepPlaying
      queueNext(next)
    }
    if (playing && !keepPlaying) emit("pause")
  }

  // Every request of a source: with its headers when it goes to their host.
  @androidx.annotation.OptIn(markerClass = [UnstableApi::class])
  private fun dataSources(context: Context): DataSource.Factory {
    val base = DefaultDataSource.Factory(context.applicationContext, DefaultHttpDataSource.Factory())
    return ResolvingDataSource.Factory(base) { spec ->
      val h = headers
      if (h.isNotEmpty() && spec.uri.host == headersHost) spec.withAdditionalHeaders(h) else spec
    }
  }

  private fun readHeaders(args: JSONObject) {
    val o = args.optJSONObject("headers")
    headers = o?.keys()?.asSequence()?.associateWith { o.optString(it) }?.filterValues { it.isNotEmpty() } ?: emptyMap()
    headersHost = if (headers.isEmpty()) null else Uri.parse(src).host
  }

  /** A command of the page; runs on the main thread (ExoPlayer's). */
  fun command(context: Context, cmd: String, args: JSONObject) {
    main.post {
      appContext = context.applicationContext
      val p = player(context)
      when (cmd) {
        "load" -> {
          stopOutgoing()
          src = args.optString("src", "")
          readHeaders(args)
          meta = args.optJSONObject("meta") ?: JSONObject()
          metaSent = false
          p.stop()
          p.clearMediaItems()
          // The page went there itself (a tap, a fade's end): what came before goes.
          val k = upcoming.indexOfFirst { it.src == src }
          if (k >= 0) repeat(k + 1) { upcoming.removeAt(0) }
          if (src.isNotEmpty()) {
            p.setMediaItem(item(context, src))
            p.prepare()
            queueNext(p)
          }
          KaonaOutput.song(src, meta.optString("trackId"))
          emit("emptied", "loadstart")
        }
        // The songs after the current one (native-queue.js): the next one waits.
        "queue" -> {
          val list = args.optJSONArray("items") ?: JSONArray()
          upcoming = (0 until list.length()).mapNotNull { list.optJSONObject(it) }
            .filter { it.optString("src").isNotEmpty() }
            .map { Song(it.optString("src"), it.optString("trackId"), it) }
            .toMutableList()
          args.optJSONObject("current")?.let { c -> if (c.optString("src") == src) { for (key in c.keys()) meta.put(key, c.get(key)); KaonaOutput.song(src, meta.optString("trackId")) } }
          queueNext(p)
        }
        // The ten-band equalizer (audio-output.js): on the phone's player.
        "eq" -> local?.let { KaonaEq.apply(it.audioSessionId, args) }
        // Speed, reverb and « Stretched » (KaonaFx.kt, native-fx.js): the
        // phone's players now, then the page knows the engine has them.
        "fx" -> {
          KaonaFx.set(args)
          local?.playbackParameters = KaonaFx.params()
          outgoing?.playbackParameters = KaonaFx.params()
          tellPosition()
          KaonaMedia.webView?.evaluateJavascript("window.__kaonaFx && window.__kaonaFx()", null)
        }
        // What the current song is (title, cover): for the TV.
        "meta" -> { for (key in args.keys()) if (key != "cmd") meta.put(key, args.get(key)); KaonaOutput.song(src, meta.optString("trackId")) }
        "play" -> {
          if (p.playbackState == Player.STATE_ENDED) p.seekTo(0)
          if (p.playbackState == Player.STATE_IDLE && src.isNotEmpty()) p.prepare()
          p.playWhenReady = true
        }
        "pause" -> { stopOutgoing(); p.playWhenReady = false }
        "seek" -> { stopOutgoing(); p.seekTo((args.optDouble("t", 0.0) * 1000).toLong().coerceAtLeast(0)) }
        // The now playing screen's visualizer (np-backdrop.js): the music's
        // levels while it is open (KaonaMeter).
        "meter" -> KaonaMeter.set(args.optBoolean("on", false))
        // The page's volume (fades, its slider) is the phone's; the Cast
        // device keeps its own (its remote, the volume keys).
        "volume" -> {
          pageVolume = args.optDouble("v", 1.0).toFloat().coerceIn(0f, 1f)
          // While a song rises, the ramp sets it.
          if (p === local && outgoing == null) p.volume = pageVolume
        }
        // The crossfade's length, in seconds (crossfade.js); 0: none.
        "crossfade" -> { xfadeMs = (args.optDouble("seconds", 0.0).coerceIn(0.0, 12.0) * 1000).toLong(); if (xfadeMs == 0L) stopOutgoing() }
        "stop" -> { src = ""; metaSent = false; KaonaOutput.song("", ""); upcoming.clear(); p.stop(); p.clearMediaItems(); emit("emptied") }
        "outputs" -> if (context is android.app.Activity) KaonaCast.choose(context) { showOutputs(context) } else showOutputs(context)
        "network" -> KaonaNetwork.watch(context)
        // Kaona's mobile data since a time (KaonaData.kt, data-usage.js).
        "data-usage" -> KaonaData.report(context, args.optLong("since", 0L))
        // Kaona's language in Android's settings (KaonaLocale.kt, android-locale.js).
        "app-locale" -> KaonaLocale.report(context)
        "set-app-locale" -> KaonaLocale.set(context, args.optString("tag", ""))
        // The bars' heights, for the page under them (KaonaInsets.kt).
        "insets" -> KaonaInsets.send()
        // A tap's tick, the system's (mobile.js haptic), as the iPhone's.
        "haptic" -> KaonaMedia.webView?.let { web -> web.post { web.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK) } }
        // Downloads the phone makes by itself, Kaona closed (KaonaDownloads.kt).
        "downloads" -> KaonaDownloads.schedule(context, args.optJSONArray("items") ?: JSONArray(), args.optBoolean("wifiOnly", true))
        "downloads-collect" -> KaonaDownloads.collect(context)
        // Another account on this device (account-switch.js): what is kept of the last one outside the page.
        "account-clear" -> {
          KaonaDownloads.clear(context)
          KaonaMedia.setAutoTree(context, "{}")
          fr.lucasmoreau.kaona.video.android.KaonaRemoteService.forget(context)
        }
        // Text to send, through Android's share sheet (« Écouter ensemble »'s link).
        "share-text" -> {
          val send = android.content.Intent(android.content.Intent.ACTION_SEND).setType("text/plain")
            .putExtra(android.content.Intent.EXTRA_TEXT, args.optString("text"))
          val chooser = android.content.Intent.createChooser(send, args.optString("title").ifEmpty { null })
          if (context !is android.app.Activity) chooser.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
          context.startActivity(chooser)
        }
        // A playlist as a file (.m3u8, playlist-io.js) through the share sheet:
        // written in the cache, lent by the FileProvider (xml/file_paths.xml).
        "share-file" -> {
          val name = args.optString("name").replace(Regex("[\\\\/:*?\"<>|]"), "_").ifEmpty { "playlist.m3u8" }
          val dir = java.io.File(context.cacheDir, "shared").apply { mkdirs() }
          dir.listFiles()?.forEach { it.delete() }
          val file = java.io.File(dir, name).apply { writeText(args.optString("text")) }
          val uri = androidx.core.content.FileProvider.getUriForFile(context, context.packageName + ".fileprovider", file)
          val send = android.content.Intent(android.content.Intent.ACTION_SEND).setType(args.optString("mime").ifEmpty { "text/plain" })
            .putExtra(android.content.Intent.EXTRA_STREAM, uri)
            .putExtra(android.content.Intent.EXTRA_SUBJECT, args.optString("title"))
            .addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
          val chooser = android.content.Intent.createChooser(send, args.optString("title").ifEmpty { null })
          if (context !is android.app.Activity) chooser.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
          context.startActivity(chooser)
        }
        // « Ajouter à l'écran d'accueil » (KaonaShortcuts, home-shortcut.js).
        "pin-shortcut" -> KaonaShortcuts.pin(context, args)
        "downloads-ack" -> KaonaDownloads.ack(context, args.optJSONArray("ids") ?: JSONArray())
        // The address a Cast device would get for a source, in the journal
        // (adb logcat -s Kaona): to try the relay without a Chromecast. Debug
        // builds only, and without its token.
        "relay" -> if (BuildConfig.DEBUG) {
          val link = KaonaRelay.reachable(context, args.optString("src", ""))
          android.util.Log.i("Kaona", "relais : ${link.replace(Regex("/r/[0-9a-f]+/"), "/r/…/")}")
        }
      }
    }
  }

  // The system's output picker, like AirPlay's on the iPhone: Android 14's
  // switcher, the media output panel before, the Bluetooth settings at worst.
  private fun showOutputs(context: Context) {
    if (android.os.Build.VERSION.SDK_INT >= 34) {
      try { if (android.media.MediaRouter2.getInstance(context).showSystemOutputSwitcher()) return } catch (e: Exception) { /* next */ }
    }
    val panel = android.content.Intent("com.android.settings.panel.action.MEDIA_OUTPUT")
      .putExtra("com.android.settings.panel.extra.PACKAGE_NAME", context.packageName)
      .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
    try { context.startActivity(panel); return } catch (e: Exception) { /* next */ }
    try {
      context.startActivity(android.content.Intent(android.provider.Settings.ACTION_BLUETOOTH_SETTINGS).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (e: Exception) { /* nothing to open */ }
  }

  // A server's stream (http, https, HLS for SoundCloud), or a file of the
  // device: an offline track, served to the page as http://asset.localhost/<path>.
  // For the Cast device: an address it can open (KaonaRelay), a type, and the
  // title and cover it shows.
  // Its id is the page's address, whatever the player opens.
  private fun item(context: Context, url: String, m: JSONObject = meta): MediaItem {
    if (player != null && player !== local) return castItem(context, url, m)
    val asset = Regex("^(?:asset://localhost/|https?://asset\\.localhost/)(.+)$").find(url)
    if (asset != null) return MediaItem.Builder().setUri(Uri.fromFile(File(Uri.decode(asset.groupValues[1])))).setMediaId(url).build()
    val b = MediaItem.Builder().setUri(url).setMediaId(url)
    if (url.contains(".m3u8")) b.setMimeType(MimeTypes.APPLICATION_M3U8)
    return b.build()
  }

  private fun castItem(context: Context, url: String, meta: JSONObject): MediaItem {
    val target = KaonaRelay.reachable(context, url, if (Uri.parse(url).host == headersHost) headers else emptyMap())
    val mime = if (url.contains(".m3u8")) MimeTypes.APPLICATION_M3U8 else KaonaRelay.mimeOf(Uri.parse(url).lastPathSegment ?: "")
    val md = MediaMetadata.Builder()
      .setTitle(meta.optString("title").ifEmpty { null })
      .setArtist(meta.optString("artist").ifEmpty { null })
      .setAlbumTitle(meta.optString("album").ifEmpty { null })
    meta.optString("cover").takeIf { it.isNotEmpty() }?.let { md.setArtworkUri(Uri.parse(KaonaRelay.reachable(context, it))) }
    return MediaItem.Builder().setUri(target).setMediaId(url).setMimeType(mime).setMediaMetadata(md.build()).build()
  }

  private fun emit(vararg types: String) = emit(JSONObject(), *types)

  private fun emit(extra: JSONObject, vararg types: String) {
    val p = player ?: return
    val web = KaonaMedia.webView ?: return
    val duration = p.duration
    val state = extra
      .put("types", JSONArray(types.toList()))
      .put("src", src)
      .put("t", p.currentPosition / 1000.0)
      .put("d", if (duration == C.TIME_UNSET) JSONObject.NULL else duration / 1000.0)
      .put("paused", !p.playWhenReady)
      .put("ended", p.playbackState == Player.STATE_ENDED)
      .put("ready", when (p.playbackState) { Player.STATE_READY -> 4; Player.STATE_BUFFERING -> if (metaSent) 2 else 1; else -> 0 })
    web.evaluateJavascript("window.__kaonaAudio && window.__kaonaAudio($state)", null)
  }

  fun release() {
    main.removeCallbacks(tick)
    outgoing?.release()
    outgoing = null
    KaonaEq.release()
    local?.release()
    local = null
    player = null
  }
}
