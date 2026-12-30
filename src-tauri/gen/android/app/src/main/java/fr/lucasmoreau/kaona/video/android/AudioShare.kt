package fr.lucasmoreau.kaona.video.android

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.media3.exoplayer.ExoPlayer
import org.json.JSONObject
import java.io.OutputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

/**
 * Bornes et adresses du serveur d'[AudioShare], à part pour être testées sans Android. Ces bornes tiennent un
 * appareil du réseau qui enverrait trop, ou rien.
 */
internal object ShareRequest {
    /** Ligne de requête et en-têtes ensemble, au plus (les sorties du PC tiennent en quelques Kio). */
    const val MAX_HEAD = 32 * 1024
    /** Connexions /sync tenues en même temps, au plus. */
    const val MAX_CLIENTS = 8
    /** Délai pour recevoir la requête entière. */
    const val READ_TIMEOUT_MS = 15_000

    /**
     * La ligne de requête (« GET /sync HTTP/1.1 »), une fois les en-têtes lus jusqu'à la ligne vide ; null si la
     * connexion finit avant, si la ligne est vide ou si le tout dépasse [max] octets.
     */
    fun readRequestLine(input: java.io.InputStream, max: Int = MAX_HEAD): String? {
        val line = java.io.ByteArrayOutputStream()
        var first: String? = null
        var total = 0
        while (true) {
            val b = input.read()
            if (b < 0) return null
            if (++total > max) return null
            if (b != '\n'.code) {
                line.write(b)
                continue
            }
            val s = line.toString("ISO-8859-1").trimEnd('\r')
            line.reset()
            if (first == null) {
                if (s.isEmpty()) return null
                first = s
            } else if (s.isEmpty()) {
                return first
            }
        }
    }

    /** Un jeton neuf : 32 chiffres hexadécimaux. */
    fun newToken(): String = ByteArray(16).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }

    /**
     * Ce que demande la ligne de requête : « sync » (le flux de position), ou ce qui suit « d= » (les sorties du PC),
     * précédé de « outputs: ». Null si l'adresse ne porte pas le [token] du partage en cours.
     */
    fun wanted(line: String, token: String): String? {
        val parts = line.split(' ')
        if (parts.size != 3 || parts[0] != "GET" || token.isEmpty()) return null
        val path = parts[1].substringBefore('?')
        val given = path.substringAfterLast('/')
        if (!MessageDigest.isEqual(given.toByteArray(), token.toByteArray())) return null
        return when (path.removeSuffix("/$given")) {
            "/sync" -> "sync"
            "/outputs" -> "outputs:" + parts[1].substringAfter("?d=", "")
            else -> null
        }
    }
}

/**
 * Le son du film ailleurs (« Écouter sur… ») : cette box (ou ce téléphone) garde l'image et coupe son son ;
 * un autre appareil Kaona du réseau local (le PC et ses enceintes, son casque Bluetooth) joue la même
 * piste audio, calée sur la position diffusée ici.
 *
 * Ici, un petit serveur HTTP sur l'adresse du réseau local (port 47830) : GET /sync/<jeton> tient une connexion ouverte
 * (text/event-stream) et y écrit, cinq fois par seconde, la position de la lecture, l'état lecture/pause,
 * la vitesse, l'heure de la box (horloge monotone, en ms) et le décalage voulu par l'utilisateur. Le PC en
 * déduit l'écart entre les deux horloges et règle sa lecture (src/app/audio-follow.js).
 *
 * Le jeton est tiré à chaque partage. Le PC le reçoit avec l'adresse du flux, par le serveur Jellyfin où les deux
 * appareils sont connectés ; sans lui, le serveur répond 404. Il ne donne que la position de lecture du film en
 * cours, et ne reçoit que la liste des sorties audio du PC.
 */
object AudioShare {
    private const val TAG = "KaonaAudioShare"
    const val PORT = 47830

    @Volatile var active = false
        private set
    @Volatile private var delayMs = 0
    @Volatile private var snapshot = JSONObject()
    // Les sorties audio de l'appareil qui écoute (le PC) : { current, list: [{ name, label }] }, qu'il
    // envoie lui-même par GET /outputs/<jeton>?d=… ; la page de la box les propose sous « Écouter sur ».
    @Volatile var peerOutputs = ""
        private set
    /** Un appareil lit le flux de position. */
    val followed get() = clients.isNotEmpty()
    private var server: ServerSocket? = null
    @Volatile private var token = ""
    private var address = ""
    private val clients = CopyOnWriteArrayList<OutputStream>()
    private val main = Handler(Looper.getMainLooper())
    private var playerRef: () -> ExoPlayer? = { null }

    private fun isPrivate(ip: String): Boolean {
        val p = ip.split('.').mapNotNull { it.toIntOrNull() }
        if (p.size != 4) return false
        return p[0] == 10 || (p[0] == 192 && p[1] == 168) || (p[0] == 172 && p[1] in 16..31) || p[0] == 127
    }

    /** L'adresse de cet appareil sur le réseau local (192.168.x.x…), pour la donner à l'autre appareil. */
    fun lanAddress(): String =
        NetworkInterface.getNetworkInterfaces().toList()
            .filter { it.isUp && !it.isLoopback }
            .flatMap { it.inetAddresses.toList() }
            .filterIsInstance<Inet4Address>()
            .map { it.hostAddress.orEmpty() }
            .firstOrNull { isPrivate(it) && !it.startsWith("127.") }
            .orEmpty()

    // La position, lue sur le fil principal (ExoPlayer l'exige), cinq fois par seconde.
    private val tick = object : Runnable {
        override fun run() {
            if (!active) return
            val p = playerRef()
            val o = JSONObject()
                .put("t", SystemClock.elapsedRealtime())
                .put("delay", delayMs)
            if (p == null || p.mediaItemCount == 0) {
                o.put("stopped", true)
            } else {
                o.put("pos", p.currentPosition)
                    .put("playing", p.isPlaying)
                    .put("speed", p.playbackParameters.speed.toDouble())
                if (p.volume != 0f) p.volume = 0f
            }
            snapshot = o
            main.postDelayed(this, 200)
        }
    }

    /** Démarre (ou garde) le serveur ; rend « ip:port/sync/<jeton> » à donner au PC, « » s'il ne peut pas démarrer. */
    fun start(player: () -> ExoPlayer?): String {
        playerRef = player
        if (!active) {
            val ip = lanAddress()
            if (ip.isEmpty()) return ""
            val s = try {
                ServerSocket(PORT, ShareRequest.MAX_CLIENTS, InetAddress.getByName(ip))
            } catch (e: Exception) {
                Log.w(TAG, "Serveur impossible : ${e.message}")
                return ""
            }
            token = ShareRequest.newToken()
            address = ip
            server = s
            active = true
            main.post(tick)
            thread(name = "kaona-audio-share", isDaemon = true) { acceptLoop(s) }
            thread(name = "kaona-audio-share-out", isDaemon = true) { writeLoop() }
        }
        return "$address:$PORT/sync/$token"
    }

    fun setDelay(ms: Int) {
        delayMs = ms.coerceIn(-1000, 1000)
    }

    /** Arrête le partage : le son revient sur cet appareil, l'autre appareil s'arrête. */
    fun stop(restoreVolume: Float) {
        if (!active) return
        snapshot = JSONObject().put("t", SystemClock.elapsedRealtime()).put("stopped", true)
        peerOutputs = ""
        broadcast()
        active = false
        token = ""
        main.removeCallbacks(tick)
        try { server?.close() } catch (_: Exception) {}
        server = null
        clients.forEach { try { it.close() } catch (_: Exception) {} }
        clients.clear()
        main.post { playerRef()?.volume = restoreVolume }
    }

    private fun acceptLoop(s: ServerSocket) {
        while (active && !s.isClosed) {
            val sock: Socket = try { s.accept() } catch (_: Exception) { break }
            val ip = sock.inetAddress?.hostAddress.orEmpty()
            if (!isPrivate(ip)) {
                try { sock.close() } catch (_: Exception) {}
                continue
            }
            thread(isDaemon = true) {
                try {
                    sock.tcpNoDelay = true
                    // La requête : le flux de position, ou les sorties du PC.
                    // Lue en 15 s et 32 Kio au plus : un appareil du réseau qui n'envoie
                    // rien, ou sans fin, ne tient plus un fil de la box.
                    sock.soTimeout = ShareRequest.READ_TIMEOUT_MS
                    val first = ShareRequest.readRequestLine(java.io.BufferedInputStream(sock.getInputStream()))
                    if (first == null) {
                        sock.close()
                        return@thread
                    }
                    val out = sock.getOutputStream()
                    val wanted = ShareRequest.wanted(first, token)
                    if (wanted == null) {
                        out.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
                        out.flush()
                        sock.close()
                        return@thread
                    }
                    if (wanted.startsWith("outputs:")) {
                        val d = java.net.URLDecoder.decode(wanted.removePrefix("outputs:"), "UTF-8")
                        if (d.length < 8000) peerOutputs = d
                        out.write("HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n".toByteArray())
                        out.flush()
                        sock.close()
                        return@thread
                    }
                    // Un PC écoute, parfois deux : au-delà de MAX_CLIENTS, la place est refusée.
                    if (clients.size >= ShareRequest.MAX_CLIENTS) {
                        out.write("HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
                        out.flush()
                        sock.close()
                        return@thread
                    }
                    // Le flux : plus rien n'est lu sur cette connexion, seulement écrit.
                    sock.soTimeout = 0
                    out.write(
                        ("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\n" +
                            "Access-Control-Allow-Origin: *\r\nConnection: keep-alive\r\n\r\n").toByteArray()
                    )
                    out.flush()
                    clients.add(out)
                } catch (_: Exception) {
                    try { sock.close() } catch (_: Exception) {}
                }
            }
        }
    }

    private fun writeLoop() {
        while (active) {
            broadcast()
            try { Thread.sleep(200) } catch (_: InterruptedException) { break }
        }
    }

    private fun broadcast() {
        val line = "data: $snapshot\n\n".toByteArray()
        for (c in clients) {
            try {
                c.write(line)
                c.flush()
            } catch (_: Exception) {
                clients.remove(c)
            }
        }
    }
}
