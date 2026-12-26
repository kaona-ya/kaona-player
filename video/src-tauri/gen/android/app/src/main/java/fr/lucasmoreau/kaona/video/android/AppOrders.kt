package fr.lucasmoreau.kaona.video.android

import android.net.Uri
import android.util.Log
import android.webkit.WebView
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject

/**
 * Les ordres de la page qui règlent l'appareil : le serveur confié au service de la télécommande, un toucher
 * de l'écran, une mise à jour, l'accueil de la box et sa tuile de l'ordinateur, la fréquence de l'interface, le
 * grain et le voile gardés, l'image de la télé, les réglages d'accessibilité à ouvrir, l'Accueil Kaona à ouvrir,
 * ses rangées et la liste de l'écran de veille. Ils passent par un canal
 * à eux (window.KaonaAndroidOrders, androidOrder dans android-video.js), que le WebView ne donne qu'aux pages
 * servies par l'appli.
 *
 * Un ordre : {"name": "tapAt", "args": [12, 34]}. Il ne rend rien ; reçu sur le fil principal.
 */
object AppOrders {
    private const val NAME = "KaonaAndroidOrders"

    // L'adresse des pages de l'appli sur Android (Tauri), en développement aussi.
    val ORIGINS = setOf("http://tauri.localhost", "https://tauri.localhost")

    /** À appeler avant le chargement de la page. Un WebView sans ce canal : ces ordres n'existent pas. */
    fun attach(webView: WebView, run: (name: String, args: JSONArray) -> Unit) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            Log.w("KaonaVideo", "WebView trop ancien : ni télécommande tenue par le service, ni mise à jour dans l'appli, ni réglages de la box")
            return
        }
        WebViewCompat.addWebMessageListener(webView, NAME, ORIGINS) { _, message: WebMessageCompat, _: Uri, _, _ ->
            var name = "?"
            try {
                val order = JSONObject(message.data ?: "")
                name = order.optString("name")
                run(name, order.optJSONArray("args") ?: JSONArray())
            } catch (t: Throwable) {
                Log.w("KaonaVideo", "Ordre de la page refusé ($name) : ${t.javaClass.simpleName}")
            }
        }
    }
}
