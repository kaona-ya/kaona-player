package fr.lucasmoreau.kaona.video.android

import android.content.Context
import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager

/**
 * La télé LG du salon, pilotée par la box elle-même (webOS, SSAP sur wss://IP:3001) : quand un film
 * arrive (« Lire sur la TV » depuis le téléphone, l'iPhone ou le PC), la box bascule la télé sur sa
 * propre entrée HDMI. Le même protocole que le PC (src-tauri/src/lgtv.rs) :
 *  - la première fois, la télé demande d'accepter Kaona Video (une fois, à la télécommande de la LG) ;
 *  - la clé rendue, l'adresse de la télé et l'entrée de la box restent dans les préférences de l'appli.
 * Réseau local seulement : le certificat de la télé (auto-signé) n'est accepté que pour une adresse privée.
 */
object LgTv {
    private const val TAG = "KaonaLgTv"
    private const val PREFS = "kaona_lgtv"
    private val PERMISSIONS = listOf(
        "LAUNCH", "CONTROL_INPUT_TV", "READ_INPUT_DEVICE_LIST", "READ_POWER_STATE",
        "CONTROL_POWER", "READ_RUNNING_APPS", "READ_APP_STATUS", "WRITE_NOTIFICATION_TOAST",
    )
    private val BOX_LABEL = Regex("xiaomi|ott|google|android|box|chromecast", RegexOption.IGNORE_CASE)
    private val io = Executors.newSingleThreadExecutor()
    @Volatile private var busy = false

    private fun isPrivate(ip: String): Boolean {
        val p = ip.split('.').mapNotNull { it.toIntOrNull() }
        if (p.size != 4) return false
        return p[0] == 10 || (p[0] == 192 && p[1] == 168) || (p[0] == 172 && p[1] in 16..31)
    }

    private val trustAll = object : X509TrustManager {
        override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) {}
        override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {}
        override fun getAcceptedIssuers(): Array<X509Certificate> = arrayOf()
    }

    private fun client(): OkHttpClient {
        val ssl = SSLContext.getInstance("TLS").apply { init(null, arrayOf<TrustManager>(trustAll), SecureRandom()) }
        return OkHttpClient.Builder()
            .sslSocketFactory(ssl.socketFactory, trustAll)
            .hostnameVerifier { host, _ -> isPrivate(host) }
            .connectTimeout(4, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.MILLISECONDS)
            .build()
    }

    /** Se relie, s'appaire (clé connue, sinon demande sur la télé), envoie les requêtes. Rend (clé, réponses). */
    private fun run(
        ip: String,
        key: String,
        requests: List<Pair<String, JSONObject>>,
        then: ((List<JSONObject>) -> Pair<String, JSONObject>?)? = null,
    ): Pair<String, List<JSONObject>> {
        require(isPrivate(ip)) { "la télé doit être sur le réseau local" }
        val inbox = LinkedBlockingQueue<JSONObject>()
        val closed = JSONObject().put("type", "__closed")
        val ws = client().newWebSocket(Request.Builder().url("wss://$ip:3001").build(), object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                try { inbox.put(JSONObject(text)) } catch (_: Exception) {}
            }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { inbox.put(closed) }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { inbox.put(closed) }
        })
        try {
            val payload = JSONObject()
                .put("forcePairing", false)
                .put("pairingType", "PROMPT")
                .put("manifest", JSONObject().put("manifestVersion", 1).put("appVersion", "1.1").put("permissions", JSONArray(PERMISSIONS)))
            if (key.isNotEmpty()) payload.put("client-key", key)
            ws.send(JSONObject().put("id", "register").put("type", "register").put("payload", payload).toString())
            // « registered » : tout de suite avec la clé, sinon quand la demande est acceptée sur la télé.
            val deadline = System.currentTimeMillis() + 65_000
            var clientKey = ""
            while (true) {
                val left = deadline - System.currentTimeMillis()
                if (left <= 0) error("la demande n'a pas été acceptée sur la télé")
                val m = inbox.poll(left, TimeUnit.MILLISECONDS) ?: continue
                when (m.optString("type")) {
                    "registered" -> { clientKey = m.optJSONObject("payload")?.optString("client-key").orEmpty(); break }
                    "error" -> error("la télé refuse : ${m.optString("error")}")
                    "__closed" -> error("la télé a fermé la connexion")
                }
            }
            val answers = mutableListOf<JSONObject>()
            fun ask(id: String, uri: String, body: JSONObject) {
                ws.send(JSONObject().put("id", id).put("type", "request").put("uri", uri).put("payload", body).toString())
                while (true) {
                    val m = inbox.poll(8, TimeUnit.SECONDS) ?: error("pas de réponse de la télé")
                    if (m.optString("type") == "__closed") error("la télé a fermé la connexion")
                    if (m.optString("id") == id) {
                        if (m.optString("type") == "error") error("la télé refuse $uri : ${m.optString("error")}")
                        answers.add(m.optJSONObject("payload") ?: JSONObject())
                        break
                    }
                }
            }
            requests.forEachIndexed { i, (uri, body) -> ask("r$i", uri, body) }
            // Une requête de plus, bâtie sur les réponses reçues (refermer l'alerte qu'on vient d'ouvrir).
            then?.invoke(answers)?.let { (uri, body) -> ask("then", uri, body) }
            return clientKey to answers
        } finally {
            ws.close(1000, null)
        }
    }

    /** Les adresses du réseau local qui répondent sur le port 3001 (webOS), dans le /24 de la box. */
    private fun discover(): List<String> {
        val own = NetworkInterface.getNetworkInterfaces().toList()
            .flatMap { it.inetAddresses.toList() }
            .filterIsInstance<Inet4Address>()
            .map { it.hostAddress.orEmpty() }
            .firstOrNull { isPrivate(it) && !it.startsWith("127.") } ?: return emptyList()
        val prefix = own.substringBeforeLast('.')
        val pool = Executors.newFixedThreadPool(48)
        val found = java.util.Collections.synchronizedList(mutableListOf<String>())
        (1..254).map { "$prefix.$it" }.filter { it != own }.forEach { ip ->
            pool.execute {
                try {
                    Socket().use { s -> s.connect(InetSocketAddress(ip, 3001), 400); found.add(ip) }
                } catch (_: Exception) {}
            }
        }
        pool.shutdown()
        pool.awaitTermination(8, TimeUnit.SECONDS)
        return found.sorted()
    }

    /** La télé est-elle reliée (adresse et clé connues) ? Sans elle, pas de raccourci HDMI. */
    fun isLinked(ctx: Context): Boolean {
        val p = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return p.getString("ip", "").orEmpty().isNotEmpty() && p.getString("key", "").orEmpty().isNotEmpty()
    }

    /** Le modèle exact de la LG reliée (getSystemInfo), gardé pour la carte « Ta télé ». Une fois. */
    @Volatile private var modelAsked = false
    fun fetchModel(ctx: Context) {
        val prefs = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (modelAsked || prefs.getString("model", "").orEmpty().isNotEmpty()) return
        modelAsked = true
        io.execute {
            try {
                val ip = prefs.getString("ip", "").orEmpty()
                val key = prefs.getString("key", "").orEmpty()
                if (ip.isEmpty() || key.isEmpty()) return@execute
                val (_, ans) = run(ip, key, listOf("ssap://system/getSystemInfo" to JSONObject()))
                val model = ans.firstOrNull()?.optString("modelName").orEmpty()
                if (model.isNotEmpty()) prefs.edit().putString("model", model).apply()
            } catch (e: Exception) {
                Log.w(TAG, "Modèle de la télé illisible : ${e.message}")
                modelAsked = false
            }
        }
    }

    /**
     * Un réglage d'image de la télé (le TruMotion pendant un film), pour le mode d'image du moment : la LG
     * garde un jeu de réglages par entrée et par type d'image (SDR, HDR, Dolby Vision).
     * webOS n'ouvre pas ses réglages d'image au réseau. Le chemin connu (LGTV Companion, Home Assistant) :
     * une alerte dont la fermeture déclenche l'appel interne, créée puis refermée aussitôt. Aucune réponse
     * ne dit si le réglage a pris ; `onDone(ok, message)` dit seulement que la télé a reçu l'ordre.
     */
    fun setPicture(ctx: Context, settings: JSONObject, onDone: (Boolean, String) -> Unit = { _, _ -> }) {
        val prefs = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        io.execute {
            try {
                val ip = prefs.getString("ip", "").orEmpty()
                val key = prefs.getString("key", "").orEmpty()
                if (ip.isEmpty() || key.isEmpty()) error("télé non reliée")
                val luna = "luna://com.webos.settingsservice/setSystemSettings"
                val params = JSONObject().put("category", "picture").put("settings", settings)
                val call = JSONObject().put("uri", luna).put("params", params)
                val alert = JSONObject()
                    .put("message", " ")
                    .put("buttons", JSONArray().put(JSONObject().put("label", "").put("onClick", luna).put("params", params)))
                    .put("onclose", call)
                    .put("onfail", call)
                run(ip, key, listOf("ssap://system.notifications/createAlert" to alert)) { answers ->
                    val id = answers.firstOrNull()?.optString("alertId").orEmpty()
                    if (id.isEmpty()) error("la télé n'a pas ouvert l'alerte")
                    "ssap://system.notifications/closeAlert" to JSONObject().put("alertId", id)
                }
                Log.i(TAG, "Image de la télé réglée : $settings")
                onDone(true, "")
            } catch (e: Exception) {
                Log.w(TAG, "Réglage de l'image impossible : ${e.message}")
                onDone(false, e.message.orEmpty())
            }
        }
    }

    /** L'entrée de la télé où est branchée cette box (connue après le premier passage sur elle). */
    fun boxInput(ctx: Context): String =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("input", "").orEmpty()

    /** Les entrées de la télé : (id, nom, branchée). `null` si la télé ne répond pas. Sur un fil à part. */
    fun listInputs(ctx: Context, onDone: (List<Triple<String, String, Boolean>>?) -> Unit) {
        val prefs = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        io.execute {
            try {
                val ip = prefs.getString("ip", "").orEmpty()
                val key = prefs.getString("key", "").orEmpty()
                if (ip.isEmpty() || key.isEmpty()) error("télé non reliée")
                val (_, ans) = run(ip, key, listOf("ssap://tv/getExternalInputList" to JSONObject()))
                val devices = ans.firstOrNull()?.optJSONArray("devices") ?: JSONArray()
                onDone((0 until devices.length()).mapNotNull { devices.optJSONObject(it) }.map {
                    Triple(it.optString("id"), it.optString("label").ifEmpty { it.optString("id") }, it.optBoolean("connected"))
                })
            } catch (e: Exception) {
                Log.w(TAG, "Entrées de la télé illisibles : ${e.message}")
                onDone(null)
            }
        }
    }

    /** La télé sur une entrée donnée (un raccourci HDMI de l'Accueil Kaona). Sur un fil à part. */
    fun switchToInput(ctx: Context, input: String, onDone: (Boolean, String) -> Unit = { _, _ -> }) {
        if (busy) {
            onDone(false, "busy")
            return
        }
        busy = true
        val prefs = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        io.execute {
            try {
                val ip = prefs.getString("ip", "").orEmpty()
                val key = prefs.getString("key", "").orEmpty()
                if (ip.isEmpty() || key.isEmpty()) error("télé non reliée")
                run(ip, key, listOf("ssap://tv/switchInput" to JSONObject().put("inputId", input)))
                onDone(true, input)
            } catch (e: Exception) {
                onDone(false, e.message.orEmpty())
            } finally {
                busy = false
            }
        }
    }

    private val PC_LABEL = Regex("pc|ordinateur|computer|windows|nvidia|geforce|radeon|amd|intel|desktop", RegexOption.IGNORE_CASE)

    /**
     * La télé sur l'entrée HDMI du PC (la tuile « Mon ordinateur » de l’Accueil Kaona). L'entrée est trouvée
     * une fois puis gardée : une entrée branchée dont le nom fait penser à un PC, sinon la seule autre
     * entrée branchée que celle de la box. `onDone(ok, message)` est appelé à la fin (sur un fil à part).
     */
    fun switchToPc(ctx: Context, onDone: (Boolean, String) -> Unit = { _, _ -> }) {
        if (busy) {
            onDone(false, "busy")
            return
        }
        busy = true
        val prefs = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        io.execute {
            try {
                var ip = prefs.getString("ip", "").orEmpty()
                if (ip.isEmpty()) {
                    ip = discover().firstOrNull() ?: error("aucune télé LG trouvée sur le réseau")
                    prefs.edit().putString("ip", ip).apply()
                }
                var key = prefs.getString("key", "").orEmpty()
                var pc = prefs.getString("pc_input", "").orEmpty()
                if (pc.isEmpty()) {
                    val (k, ans) = run(ip, key, listOf("ssap://tv/getExternalInputList" to JSONObject()))
                    if (k.isNotEmpty()) { key = k; prefs.edit().putString("key", key).apply() }
                    val box = prefs.getString("input", "").orEmpty()
                    val devices = ans.firstOrNull()?.optJSONArray("devices") ?: JSONArray()
                    val others = (0 until devices.length()).mapNotNull { devices.optJSONObject(it) }
                        .filter { it.optBoolean("connected") && it.optString("id") != box && !BOX_LABEL.containsMatchIn(it.optString("label")) }
                    val pick = others.firstOrNull { PC_LABEL.containsMatchIn(it.optString("label")) } ?: others.firstOrNull()
                    pc = pick?.optString("id").orEmpty()
                    if (pc.isEmpty()) error("aucune autre entrée branchée sur la télé")
                    prefs.edit().putString("pc_input", pc).apply()
                }
                run(ip, key, listOf("ssap://tv/switchInput" to JSONObject().put("inputId", pc)))
                Log.i(TAG, "Télé basculée sur le PC ($pc)")
                onDone(true, pc)
            } catch (e: Exception) {
                Log.w(TAG, "Bascule vers le PC impossible : ${e.message}")
                if (e is java.net.ConnectException || e.message?.contains("fermé") == true) prefs.edit().remove("ip").apply()
                onDone(false, e.message.orEmpty())
            } finally {
                busy = false
            }
        }
    }

    /**
     * La télé sur l'entrée de la box (rien si elle y est déjà). Sans attendre : sur un fil à part.
     * `onDone(ok, message)` est appelé à la fin (sur ce fil).
     */
    fun switchToBox(ctx: Context, onDone: (Boolean, String) -> Unit = { _, _ -> }) {
        if (busy) {
            onDone(false, "busy")
            return
        }
        busy = true
        val prefs = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        io.execute {
            try {
                var ip = prefs.getString("ip", "").orEmpty()
                if (ip.isEmpty()) {
                    ip = discover().firstOrNull() ?: error("aucune télé LG trouvée sur le réseau")
                    prefs.edit().putString("ip", ip).apply()
                }
                var key = prefs.getString("key", "").orEmpty()
                var input = prefs.getString("input", "").orEmpty()
                if (input.isEmpty()) {
                    val (k, ans) = run(ip, key, listOf("ssap://tv/getExternalInputList" to JSONObject()))
                    key = k
                    prefs.edit().putString("key", key).apply()
                    val devices = ans.firstOrNull()?.optJSONArray("devices") ?: JSONArray()
                    for (i in 0 until devices.length()) {
                        val d = devices.optJSONObject(i) ?: continue
                        if (d.optBoolean("connected") && BOX_LABEL.containsMatchIn(d.optString("label"))) {
                            input = d.optString("id")
                            break
                        }
                    }
                    if (input.isEmpty()) error("entrée de la box introuvable sur la télé")
                    prefs.edit().putString("input", input).apply()
                }
                val (k2, fg) = run(ip, key, listOf("ssap://com.webos.applicationManager/getForegroundAppInfo" to JSONObject()))
                if (k2.isNotEmpty() && k2 != key) prefs.edit().putString("key", k2).apply()
                val app = fg.firstOrNull()?.optString("appId").orEmpty()
                val boxApp = "com.webos.app." + input.lowercase().replace("_", "")
                if (app != boxApp) {
                    run(ip, k2.ifEmpty { key }, listOf("ssap://tv/switchInput" to JSONObject().put("inputId", input)))
                    Log.i(TAG, "Télé basculée sur $input")
                    onDone(true, "switched")
                } else {
                    onDone(true, "")
                }
            } catch (e: Exception) {
                Log.w(TAG, "Bascule de la télé impossible : ${e.message}")
                // Une télé changée d'adresse : on la cherchera de nouveau la prochaine fois.
                if (e is java.net.ConnectException || e.message?.contains("fermé") == true) prefs.edit().remove("ip").apply()
                onDone(false, e.message.orEmpty())
            } finally {
                busy = false
            }
        }
    }
}
