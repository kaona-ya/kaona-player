package fr.lucasmoreau.kaona.video.android

import fr.lucasmoreau.kaona.player.R

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * « Kaona toujours prêt » : la box reste pilotable par Jellyfin même quand Kaona Video est fermé.
 *
 * Ce service garde la connexion de la box à Jellyfin (capacités, puis WebSocket /socket), démarre avec
 * la box (KaonaBootReceiver) et à l'ouverture de l'appli. Une seule connexion : quand l'appli est
 * ouverte, il lui transmet les ordres (window.__kaonaRemoteMessage, src/app/app.js) ; un ordre « Play »
 * ouvre l'appli (Kaona au premier plan), qui lance alors le film.
 *
 * La configuration (adresse du serveur, jeton, identifiant de l'appareil) vient de l'appli
 * (setRemoteConfig) et reste dans ses préférences privées.
 */
class KaonaRemoteService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private val http = OkHttpClient.Builder()
        .pingInterval(30, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        // Son adresse porte le jeton : elle est faite de celle qui a répondu (connect), et ne mène nulle part ailleurs.
        .followRedirects(false)
        .followSslRedirects(false)
        .build()
    private var socket: WebSocket? = null
    private var attempt = 0
    private var keepAlive: Runnable? = null
    private var configKey = ""
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    @Volatile private var stopped = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running = this
        goForeground()
        val cm = getSystemService(ConnectivityManager::class.java)
        networkCallback = object : ConnectivityManager.NetworkCallback() {
            // Le réseau revient (sortie de veille, Wi-Fi retrouvé) : on se reconnecte tout de suite.
            override fun onAvailable(network: Network) {
                main.post { if (socket == null) { attempt = 0; connect() } }
            }
        }
        try { cm?.registerDefaultNetworkCallback(networkCallback!!) } catch (_: Exception) {}
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        goForeground()
        val cfg = readConfig(this)
        val key = cfg?.toString() ?: ""
        // Nouvelle configuration (autre serveur ou nouveau jeton) : on repart de zéro.
        if (key != configKey) {
            configKey = key
            closeSocket()
            attempt = 0
            connect()
        } else if (socket == null) {
            connect()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        stopped = true
        running = null
        closeSocket()
        try { networkCallback?.let { getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(it) } } catch (_: Exception) {}
        io.shutdownNow()
        super.onDestroy()
    }

    private fun goForeground() {
        val nm = getSystemService(NotificationManager::class.java)
        if (nm?.getNotificationChannel(CHANNEL) == null) {
            nm?.createNotificationChannel(
                NotificationChannel(CHANNEL, "Kaolu toujours prêt", NotificationManager.IMPORTANCE_MIN).apply {
                    description = "La box reste pilotable depuis le PC et le téléphone."
                    setShowBadge(false)
                }
            )
        }
        val notification = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Kaolu Player est prêt")
            .setContentText("Pilotable depuis le PC et le téléphone")
            .setOngoing(true)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            } else {
                startForeground(NOTIF_ID, notification)
            }
        } catch (_: Exception) {}
    }

    private fun authHeader(cfg: JSONObject): String {
        fun q(s: String) = s.replace("\"", "")
        return "MediaBrowser Client=\"Kaona Video\", Device=\"${q(cfg.optString("deviceName", "Kaona TV"))}\", " +
            "DeviceId=\"${q(cfg.optString("deviceId"))}\", Version=\"${q(cfg.optString("version", "0.0.0"))}\", " +
            "Token=\"${q(cfg.optString("token"))}\""
    }

    private fun connect() {
        if (stopped || socket != null) return
        val cfg = readConfig(this) ?: return
        val base = cfg.optString("base").trimEnd('/')
        val token = cfg.optString("token")
        val deviceId = cfg.optString("deviceId")
        if (!base.startsWith("http") || token.isEmpty() || deviceId.isEmpty()) return
        val auth = authHeader(cfg)
        io.execute {
            // 1. Les capacités : la box sait lire des vidéos et accepte les ordres de la télécommande.
            val body = JSONObject()
                .put("PlayableMediaTypes", JSONArray().put("Video"))
                .put("SupportedCommands", JSONArray().put("DisplayMessage").put("SetAudioStreamIndex").put("SetSubtitleStreamIndex"))
                .put("SupportsMediaControl", true)
                .put("SupportsPersistentIdentifier", true)
            val answer = OwnHost.ask(base + CAPABILITIES, mapOf("Authorization" to auth), body.toString(), 8000)
            main.post {
                if (stopped) return@post
                if (answer == null || !answer.ok) return@post retryLater()
                // 2. Le canal des ordres, à l'adresse qui a répondu.
                val here = OwnHost.baseOf(answer.url, CAPABILITIES) ?: base
                val wsUrl = here.replaceFirst(Regex("^http", RegexOption.IGNORE_CASE), "ws") +
                    "/socket?ApiKey=" + URLEncoder.encode(token, "UTF-8") +
                    "&deviceId=" + URLEncoder.encode(deviceId, "UTF-8")
                socket = http.newWebSocket(Request.Builder().url(wsUrl).build(), Listener())
            }
        }
    }

    private val resumeRefresh = Runnable { readConfig(this)?.let { HomeResume.refresh(this, it) } }

    private fun retryLater() {
        if (stopped) return
        val delays = longArrayOf(2_000, 5_000, 15_000, 30_000, 60_000)
        val wait = delays[attempt.coerceAtMost(delays.size - 1)]
        attempt++
        main.postDelayed({ connect() }, wait)
    }

    private fun closeSocket() {
        keepAlive?.let { main.removeCallbacks(it) }
        keepAlive = null
        try { socket?.close(1000, null) } catch (_: Exception) {}
        socket = null
    }

    private inner class Listener : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            main.post {
                attempt = 0
                // À la (re)connexion : la rangée « Reprendre » est remise à jour (lectures faites ailleurs).
                main.postDelayed(resumeRefresh, 2_000)
            }
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            main.post { handle(webSocket, text) }
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = lost(webSocket)

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = lost(webSocket)

        private fun lost(webSocket: WebSocket) {
            main.post {
                if (socket !== webSocket) return@post
                keepAlive?.let { main.removeCallbacks(it) }
                keepAlive = null
                socket = null
                retryLater()
            }
        }
    }

    private fun handle(ws: WebSocket, text: String) {
        val msg = try { JSONObject(text) } catch (_: Exception) { return }
        when (msg.optString("MessageType")) {
            "ForceKeepAlive" -> {
                // Jellyfin donne le délai : un signe de vie deux fois plus souvent.
                val every = (msg.optLong("Data", 60).coerceAtLeast(10)) * 500
                keepAlive?.let { main.removeCallbacks(it) }
                val beat = object : Runnable {
                    override fun run() {
                        if (socket !== ws) return
                        ws.send("{\"MessageType\":\"KeepAlive\"}")
                        main.postDelayed(this, every)
                    }
                }
                keepAlive = beat
                beat.run()
            }
            "KeepAlive" -> {}
            "Play" -> openAppWith(text)
            // Une lecture a changé (sur la box ou un autre appareil) : la rangée « Reprendre » de l'Accueil
            // Kaona suit, Kaona Video ouverte ou non (relue 3 s plus tard, une fois pour une rafale).
            "UserDataChanged" -> {
                KaonaVideoPlayer.deliverRemoteMessage(text)
                main.removeCallbacks(resumeRefresh)
                main.postDelayed(resumeRefresh, 3_000)
            }
            else -> KaonaVideoPlayer.deliverRemoteMessage(text)
        }
    }

    // Un film arrive : Kaona passe au premier plan (ouvert s'il était fermé) et le lance.
    private fun openAppWith(text: String) {
        // Box en écran de veille : on le ferme, sinon Kaona s'ouvre derrière lui. Un autre écran de veille
        // (Ambiance de Google) : on réveille l'écran. Puis on laisse l'affichage se poser (1,5 s) : un
        // film en Dolby Vision lancé pendant que l'écran de veille se ferme restait noir sur la LG.
        val dreaming = KaonaDream.closeActive()
        wakeScreen()
        // La télé sur l'entrée de la box (LgTv.kt), puis le film : 2 s après une bascule, le temps que la
        // liaison HDMI se pose (un Dolby Vision lancé pendant restait noir). Une télé injoignable ne
        // retarde pas le film plus que ses 4 s d'attente.
        LgTv.switchToBox(this) { _, msg ->
            val wait = when {
                msg == "switched" -> 2_000L
                dreaming -> 1_500L
                else -> 0L
            }
            main.postDelayed({ launchWith(text) }, wait)
        }
    }

    private fun launchWith(text: String) {
        KaonaVideoPlayer.queueRemoteMessage(text)
        try {
            startActivity(
                Intent(this, MainActivity::class.java)
                    .putExtra(MainActivity.EXTRA_REMOTE, true)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
            )
        } catch (_: Exception) {}
    }

    @Suppress("DEPRECATION")
    private fun wakeScreen() {
        try {
            val pm = getSystemService(android.os.PowerManager::class.java) ?: return
            val wl = pm.newWakeLock(
                android.os.PowerManager.SCREEN_BRIGHT_WAKE_LOCK or android.os.PowerManager.ACQUIRE_CAUSES_WAKEUP,
                "kaona:play"
            )
            wl.acquire(3_000)
        } catch (_: Exception) {}
    }

    companion object {
        private const val CHANNEL = "kaona_ready"
        private const val CAPABILITIES = "/Sessions/Capabilities/Full"
        private const val NOTIF_ID = 4107
        private const val PREFS = "kaona_remote"
        @Volatile var running: KaonaRemoteService? = null

        fun readConfig(ctx: Context): JSONObject? = try {
            val raw = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("config", null)
            if (raw.isNullOrEmpty()) null else JSONObject(raw)
        } catch (_: Exception) {
            null
        }

        fun saveConfig(ctx: Context, json: String) {
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("config", json).apply()
        }

        /** Plus de serveur, compte déconnecté ou changé sur cette box : plus de connexion au serveur du précédent, ni ses titres à l'accueil et en veille. */
        fun forget(ctx: Context) {
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().commit()
            try {
                ctx.stopService(Intent(ctx, KaonaRemoteService::class.java))
            } catch (_: Exception) {}
            for (name in listOf(KaonaHome.HOME_FILE, KaonaDream.SCREENSAVER_FILE)) java.io.File(ctx.filesDir, name).delete()
            // Une liste encore en attente d'écriture : effacée à son tour, après elle.
            KaonaVideoPlayer.dropBoxFiles(ctx.filesDir)
        }

        fun start(ctx: Context) {
            if (readConfig(ctx) == null) return
            try {
                ctx.startForegroundService(Intent(ctx, KaonaRemoteService::class.java))
            } catch (_: Exception) {}
        }

        fun isConnected(): Boolean = running?.socket != null
    }
}

/** Au démarrage de la box (et après une mise à jour de Kaona) : le service de « Kaona toujours prêt ». */
class KaonaBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> KaonaRemoteService.start(context)
        }
    }
}
