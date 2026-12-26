package fr.lucasmoreau.kaona.video.android

import java.net.HttpURLConnection
import java.net.URL

/**
 * Les demandes du natif au serveur Jellyfin. Une redirection est suivie ici, dix fois au plus, sur le même hôte et
 * jamais de https vers http : la session et ce qui est écrit ne vont qu'au serveur pour lequel ils sont faits. Sur le
 * même hôte, la méthode et le contenu restent ; seul un 303 envoie chercher la réponse ailleurs, par un GET.
 * La même règle que player/own-host.js.
 */
internal object OwnHost {
    private val MOVED = setOf(301, 302, 303, 307, 308)
    private const val MOST_STEPS = 10

    /** Le statut, l'adresse qui l'a donné et, pour une réponse 2xx, son texte. */
    class Answer(val status: Int, val url: URL, val text: String) {
        val ok get() = status in 200..299
    }

    /** Un GET, ou un POST de `json` ; null sans réponse. Vers un autre hôte : la redirection elle-même (un 30x). */
    fun ask(url: String, headers: Map<String, String>, json: String? = null, readMs: Int = 10_000): Answer? = try {
        var at = URL(url)
        var body = json
        var steps = 0
        var answer: Answer
        while (true) {
            val c = (at.openConnection() as HttpURLConnection).apply {
                connectTimeout = 8000
                readTimeout = readMs
                instanceFollowRedirects = false
                for ((name, value) in headers) setRequestProperty(name, value)
            }
            body?.let {
                c.requestMethod = "POST"
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                c.outputStream.use { out -> out.write(it.toByteArray()) }
            }
            val status = c.responseCode
            val text = if (status in 200..299) c.inputStream.bufferedReader().use { it.readText() } else ""
            answer = Answer(status, at, text)
            val next = if (status in MOVED) c.getHeaderField("Location")?.let { URL(at, it) } else null
            c.disconnect()
            if (next == null || ++steps > MOST_STEPS || !sameServer(at, next)) break
            if (status == 303) body = null
            at = next
        }
        answer
    } catch (_: Exception) {
        null
    }

    fun sameServer(from: URL, to: URL): Boolean =
        from.host.equals(to.host, ignoreCase = true) && (to.protocol == from.protocol || to.protocol == "https")

    /** L'adresse du serveur, d'après celle qui a répondu pour `path` ; null si elle n'en finit pas par là. */
    fun baseOf(answered: URL, path: String): String? =
        answered.toString().substringBefore('?').takeIf { it.endsWith(path) }?.removeSuffix(path)
}
