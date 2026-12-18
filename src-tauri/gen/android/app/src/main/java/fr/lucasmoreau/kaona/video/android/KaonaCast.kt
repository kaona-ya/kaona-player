package fr.lucasmoreau.kaona.video.android

import fr.lucasmoreau.kaona.player.R

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.provider.Settings
import android.util.Log
import android.view.KeyEvent
import com.google.android.gms.cast.Cast
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.fragment.app.FragmentActivity
import androidx.mediarouter.app.MediaRouteDialogFactory
import androidx.mediarouter.media.MediaRouter
import com.google.android.gms.cast.framework.CastContext
import com.google.android.gms.cast.framework.CastOptions
import com.google.android.gms.cast.framework.CastSession
import com.google.android.gms.cast.framework.CastState
import com.google.android.gms.cast.framework.OptionsProvider
import com.google.android.gms.cast.framework.SessionManagerListener
import com.google.android.gms.cast.framework.SessionProvider
import org.json.JSONObject

// Le cast direct (Lucas, 9 nov.) : le téléphone envoie le film au récepteur Chromecast de Jellyfin (son
// appli « F007D354 », celle des applis Jellyfin), qui le lit depuis le lecteur réseau au nom du profil et y garde sa
// reprise. Kaona Video sert alors de télécommande (src/app/app.js, castMessage). Pas sur une TV Android
// (elle lit elle-même), ni sans les services Google : la page ne voit alors pas « KaonaCast ».
object KaonaCast {
    const val RECEIVER_APP_ID = "F007D354"
    const val NAMESPACE = "urn:x-cast:com.connectsdk"

    private val main = Handler(Looper.getMainLooper())
    private var activityRef: Activity? = null
    private var webRef: WebView? = null
    private var cast: CastContext? = null
    // Le message à envoyer dès que la session est ouverte (le film choisi avant d'avoir choisi la TV).
    private var pending: String? = null
    // --- La notification du cast (et l'écran verrouillé) ----------------------------------------------------
    // Ses boutons (−10 s, lecture/pause, +10 s, arrêt) et ceux de l'écran verrouillé reviennent à la page en
    // « control » ; c'est elle qui parle au récepteur (src/app/app.js, castControl).
    private const val CHANNEL = "kaona_cast"
    private const val NOTIF_ID = 4711
    private const val ACTION_PREFIX = "fr.lucasmoreau.kaona.video.CAST_"
    private var media: MediaSession? = null
    private var artUrl = ""
    private var art: Bitmap? = null
    private var lastJson = ""
    private var receiverOn = false
    private var askedPermission = false

    private fun control(action: String, value: Double = 0.0) {
        emit(JSONObject().put("kind", "control").put("action", action).put("value", value))
    }

    private val actionsReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val a = intent?.action ?: return
            if (a.startsWith(ACTION_PREFIX)) control(a.removePrefix(ACTION_PREFIX).lowercase())
        }
    }

    private fun pending(ctx: Context, action: String, code: Int): PendingIntent =
        PendingIntent.getBroadcast(ctx, code, Intent(ACTION_PREFIX + action).setPackage(ctx.packageName), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun ensureMedia(ctx: Context): MediaSession {
        media?.let { return it }
        val s = MediaSession(ctx, "KaonaCast")
        s.setCallback(object : MediaSession.Callback() {
            override fun onPlay() = control("play")
            override fun onPause() = control("pause")
            override fun onStop() = control("stop")
            override fun onFastForward() = control("fwd")
            override fun onRewind() = control("back")
            override fun onSeekTo(pos: Long) = control("seek", pos / 1000.0)
        })
        media = s
        if (!receiverOn) {
            val f = IntentFilter().apply { for (x in listOf("BACK", "TOGGLE", "FWD", "STOP")) addAction(ACTION_PREFIX + x) }
            if (Build.VERSION.SDK_INT >= 33) ctx.registerReceiver(actionsReceiver, f, Context.RECEIVER_NOT_EXPORTED) else ctx.registerReceiver(actionsReceiver, f)
            receiverOn = true
        }
        return s
    }

    // La notification « Sur la TV » : titre, affiche, position, et ses boutons. JSON de la page :
    // { title, subtitle, device, poster, playing, position, duration } (secondes).
    fun showNotification(json: String) {
        val act = activityRef ?: return
        val ctx = act.applicationContext
        lastJson = json
        val o = try { JSONObject(json) } catch (_: Exception) { return }
        if (Build.VERSION.SDK_INT >= 33 && ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            if (!askedPermission) {
                askedPermission = true
                try { act.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 4711) } catch (_: Throwable) {}
            }
            return
        }
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL, "Lecture sur la TV", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
        }
        val title = o.optString("title")
        val device = o.optString("device").ifEmpty { "la TV" }
        val playing = o.optBoolean("playing", true)
        val pos = (o.optDouble("position", 0.0) * 1000).toLong()
        val dur = (o.optDouble("duration", 0.0) * 1000).toLong()
        val poster = o.optString("poster")
        if (poster.isNotEmpty() && poster != artUrl) {
            artUrl = poster
            art = null
            Thread {
                val bmp = try { java.net.URL(poster).openStream().use { BitmapFactory.decodeStream(it) } } catch (_: Throwable) { null }
                main.post {
                    art = bmp
                    if (lastJson.isNotEmpty()) showNotification(lastJson)
                }
            }.start()
        }
        val s = ensureMedia(ctx)
        s.setMetadata(
            MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, o.optString("subtitle").ifEmpty { "Sur $device" })
                .putLong(MediaMetadata.METADATA_KEY_DURATION, dur)
                .apply { art?.let { putBitmap(MediaMetadata.METADATA_KEY_ART, it) } }
                .build()
        )
        s.setPlaybackState(
            PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_STOP or PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_FAST_FORWARD or PlaybackState.ACTION_REWIND)
                .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, pos, if (playing) 1f else 0f)
                .build()
        )
        s.isActive = true
        val open = PendingIntent.getActivity(ctx, 4710, ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: Intent(), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val icon = { res: Int -> Icon.createWithResource(ctx, res) }
        val n = Notification.Builder(ctx, CHANNEL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText("Sur $device")
            .apply { art?.let { setLargeIcon(it) } }
            .setContentIntent(open)
            .setOngoing(playing)
            .setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(Notification.Action.Builder(icon(android.R.drawable.ic_media_rew), "−10 s", pending(ctx, "BACK", 4701)).build())
            .addAction(Notification.Action.Builder(icon(if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play), if (playing) "Pause" else "Lecture", pending(ctx, "TOGGLE", 4702)).build())
            .addAction(Notification.Action.Builder(icon(android.R.drawable.ic_media_ff), "+10 s", pending(ctx, "FWD", 4703)).build())
            .addAction(Notification.Action.Builder(icon(android.R.drawable.ic_menu_close_clear_cancel), "Arrêter", pending(ctx, "STOP", 4704)).build())
            .setStyle(Notification.MediaStyle().setMediaSession(s.sessionToken).setShowActionsInCompactView(0, 1, 2))
            .build()
        try { nm.notify(NOTIF_ID, n) } catch (_: Throwable) {}
    }

    fun clearNotification() {
        val ctx = activityRef?.applicationContext ?: return
        lastJson = ""
        try { (ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager)?.cancel(NOTIF_ID) } catch (_: Throwable) {}
        media?.isActive = false
    }

    // Pourquoi le cast direct manque sur ce téléphone (la page l'affiche au toucher du bouton cast).
    var unavailable: String = "pas encore prêt"
        private set

    fun attach(activity: Activity, webView: WebView, isTv: Boolean) {
        if (isTv) return
        activityRef = activity
        webRef = webView
        val ctx = try {
            CastContext.getSharedInstance(activity)
        } catch (e: Throwable) {
            unavailable = "services Google indisponibles (${e.javaClass.simpleName}${e.message?.let { ": $it" } ?: ""})"
            Log.w("KaonaCast", "CastContext indisponible", e)
            null
        } ?: return
        unavailable = ""
        cast = ctx
        ctx.addCastStateListener { state -> emit(JSONObject().put("kind", "state").put("state", stateName(state)).put("device", deviceName())) }
        ctx.sessionManager.addSessionManagerListener(listener, CastSession::class.java)
        webView.addJavascriptInterface(Bridge(), "KaonaCast")
        resume()
    }

    // Les Chromecast ne sont cherchés sur le réseau que si quelqu'un le demande (d'habitude, le bouton cast
    // visible d'Android) : sans cela, l'état restait « aucun appareil » et l'entrée du lecteur cachée.
    // On cherche tant que Kaona est au premier plan (MainActivity.onResume / onPause).
    private val routerCallback = object : MediaRouter.Callback() {}
    private var discovering = false

    fun resume() {
        val act = activityRef ?: return
        val selector = try { cast?.mergedSelector } catch (_: Throwable) { null } ?: return
        if (discovering) return
        try {
            MediaRouter.getInstance(act).addCallback(selector, routerCallback, MediaRouter.CALLBACK_FLAG_REQUEST_DISCOVERY)
            discovering = true
        } catch (_: Throwable) {
        }
    }

    fun pause() {
        val act = activityRef ?: return
        if (!discovering) return
        try {
            MediaRouter.getInstance(act).removeCallback(routerCallback)
        } catch (_: Throwable) {
        }
        discovering = false
    }

    // La recopie de l'écran du téléphone (Smart View chez Samsung, « Caster l'écran » ailleurs) : la fenêtre
    // d'Android, pour un Chromecast qui ne lit pas le récepteur de Jellyfin. true si une fenêtre s'est ouverte.
    fun openScreenMirroring(activity: Activity?): Boolean {
        val act = activity ?: activityRef ?: return false
        val tries = listOfNotNull(
            Intent(Settings.ACTION_CAST_SETTINGS),
            act.packageManager.getLaunchIntentForPackage("com.samsung.android.smartmirroring"),
            Intent("com.samsung.android.smartmirroring.CAPTURE"),
        )
        for (i in tries) {
            try {
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                act.startActivity(i)
                return true
            } catch (_: Throwable) {
            }
        }
        return false
    }

    private fun stateName(state: Int) = when (state) {
        CastState.NO_DEVICES_AVAILABLE -> "none"
        CastState.NOT_CONNECTED -> "idle"
        CastState.CONNECTING -> "connecting"
        CastState.CONNECTED -> "connected"
        else -> "none"
    }

    private fun session(): CastSession? = try {
        cast?.sessionManager?.currentCastSession
    } catch (_: Throwable) {
        null
    }

    private fun deviceName(): String = session()?.castDevice?.friendlyName ?: ""

    private fun emit(o: JSONObject) {
        val web = webRef ?: return
        web.post {
            try {
                web.evaluateJavascript("window.__kaonaCast && window.__kaonaCast(${o})", null)
            } catch (_: Exception) {
            }
        }
    }

    // La liste des Chromecast du réseau (ou, déjà relié, la fenêtre pour s'en déconnecter) : celle d'Android.
    private fun openChooser() {
        val act = activityRef as? FragmentActivity ?: return
        val ctx = cast ?: return
        try {
            val fm = act.supportFragmentManager
            if (session()?.isConnected == true) {
                MediaRouteDialogFactory.getDefault().onCreateControllerDialogFragment().show(fm, "kaona-cast-controller")
            } else {
                val f = MediaRouteDialogFactory.getDefault().onCreateChooserDialogFragment()
                ctx.mergedSelector?.let { f.routeSelector = it }
                f.show(fm, "kaona-cast-chooser")
            }
        } catch (e: Throwable) {
            emit(JSONObject().put("kind", "error").put("message", e.message ?: "fenêtre du cast indisponible"))
        }
    }

    private fun sendNow(json: String) {
        val s = session()
        if (s != null && s.isConnected) {
            try {
                s.sendMessage(NAMESPACE, json)
            } catch (e: Throwable) {
                emit(JSONObject().put("kind", "error").put("message", e.message ?: "envoi impossible"))
            }
        } else {
            pending = json
            openChooser()
        }
    }

    private fun listen(s: CastSession) {
        try {
            s.setMessageReceivedCallbacks(NAMESPACE) { _, _, message -> emit(JSONObject().put("kind", "message").put("data", message)) }
        } catch (_: Throwable) {
        }
        try {
            s.addCastListener(object : Cast.Listener() {
                override fun onVolumeChanged() = emitVolume()
            })
        } catch (_: Throwable) {
        }
        emitVolume()
    }

    private fun emitVolume() {
        val s = session() ?: return
        emit(JSONObject().put("kind", "volume").put("level", try { s.volume } catch (_: Throwable) { 0.0 }).put("muted", try { s.isMute } catch (_: Throwable) { false }))
    }

    private fun setVolume(level: Double) {
        val s = session() ?: return
        try {
            s.volume = level.coerceIn(0.0, 1.0)
        } catch (_: Throwable) {
        }
    }

    // Les touches volume du téléphone règlent la TV pendant un cast (comme les applis de Google).
    fun handleVolumeKey(event: KeyEvent): Boolean {
        if (event.keyCode != KeyEvent.KEYCODE_VOLUME_UP && event.keyCode != KeyEvent.KEYCODE_VOLUME_DOWN) return false
        val s = session() ?: return false
        if (!s.isConnected) return false
        if (event.action == KeyEvent.ACTION_DOWN) {
            val now = try { s.volume } catch (_: Throwable) { 0.5 }
            setVolume(now + if (event.keyCode == KeyEvent.KEYCODE_VOLUME_UP) 0.05 else -0.05)
            main.postDelayed({ emitVolume() }, 250)
        }
        return true
    }

    private val listener = object : SessionManagerListener<CastSession> {
        override fun onSessionStarting(session: CastSession) {}
        override fun onSessionStarted(session: CastSession, sessionId: String) {
            listen(session)
            emit(JSONObject().put("kind", "state").put("state", "connected").put("device", session.castDevice?.friendlyName ?: ""))
            pending?.let {
                pending = null
                main.postDelayed({ sendNow(it) }, 400)
            }
        }
        override fun onSessionStartFailed(session: CastSession, error: Int) {
            pending = null
            emit(JSONObject().put("kind", "error").put("message", "la TV n’a pas répondu (code $error)"))
        }
        override fun onSessionEnding(session: CastSession) {}
        override fun onSessionEnded(session: CastSession, error: Int) {
            pending = null
            emit(JSONObject().put("kind", "ended"))
        }
        override fun onSessionResuming(session: CastSession, sessionId: String) {}
        override fun onSessionResumed(session: CastSession, wasSuspended: Boolean) {
            listen(session)
            emit(JSONObject().put("kind", "state").put("state", "connected").put("device", session.castDevice?.friendlyName ?: ""))
        }
        override fun onSessionResumeFailed(session: CastSession, error: Int) {}
        override fun onSessionSuspended(session: CastSession, reason: Int) {}
    }

    // window.KaonaCast (src/app/app.js).
    class Bridge {
        @JavascriptInterface
        fun state(): String = stateName(try { cast?.castState ?: CastState.NO_DEVICES_AVAILABLE } catch (_: Throwable) { CastState.NO_DEVICES_AVAILABLE })

        @JavascriptInterface
        fun device(): String = deviceName()

        @JavascriptInterface
        fun choose() {
            main.post { openChooser() }
        }

        // Un message pour le récepteur de Jellyfin (PlayNow, Pause, Unpause, Seek, Stop…), en JSON.
        @JavascriptInterface
        fun send(json: String) {
            main.post { sendNow(json) }
        }

        // Le volume de la TV (Chromecast), de 0 à 1, et la coupure du son.
        @JavascriptInterface
        fun setVolume(level: Double) {
            main.post { KaonaCast.setVolume(level) ; main.postDelayed({ emitVolume() }, 250) }
        }

        @JavascriptInterface
        fun setMuted(muted: Boolean) {
            main.post {
                try {
                    session()?.isMute = muted
                } catch (_: Throwable) {
                }
                main.postDelayed({ emitVolume() }, 250)
            }
        }

        // La notification du cast : la page la tient à jour (JSON), et l'enlève quand le cast s'arrête.
        @JavascriptInterface
        fun updateNotification(json: String) {
            main.post { showNotification(json) }
        }

        @JavascriptInterface
        fun clearNotification() {
            main.post { KaonaCast.clearNotification() }
        }

        @JavascriptInterface
        fun stop() {
            main.post {
                try {
                    cast?.sessionManager?.endCurrentSession(true)
                } catch (_: Throwable) {
                }
            }
        }
    }
}

// Le récepteur du cast : celui de Jellyfin (voir KaonaCast) ; AndroidManifest.xml le nomme.
class KaonaCastOptionsProvider : OptionsProvider {
    override fun getCastOptions(context: Context): CastOptions =
        CastOptions.Builder()
            .setReceiverApplicationId(KaonaCast.RECEIVER_APP_ID)
            .setStopReceiverApplicationWhenEndingSession(true)
            .build()

    override fun getAdditionalSessionProviders(context: Context): List<SessionProvider>? = null
}
