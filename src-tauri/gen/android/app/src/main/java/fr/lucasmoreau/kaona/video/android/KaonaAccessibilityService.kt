package fr.lucasmoreau.kaona.video.android

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.view.accessibility.AccessibilityEvent

/**
 * Le service d'accessibilité de Kaona Video. Il ne lit rien à l'écran et ne fait aucun geste :
 *  - tant qu'il est actif, Android laisse Kaona Video s'ouvrir de lui-même quand KaonaRemoteService reçoit
 *    un film (sinon, appli fermée, l'ouverture est bloquée) ;
 *  - « Remplacer l'accueil Google » (Réglages de Kaona Video) : quand l'accueil de Google TV s'affiche (le
 *    bouton Accueil), il ouvre l'Accueil Kaona à sa place. Il ne regarde que le nom de l'appli qui passe
 *    au premier plan, jamais son contenu. Sans ordinateur ni commande : de quoi l'offrir à un ami.
 * Activé une fois dans Paramètres → Accessibilité.
 */
class KaonaAccessibilityService : AccessibilityService() {
    private var lastSwap = 0L

    override fun onServiceConnected() {
        super.onServiceConnected()
        KaonaRemoteService.start(applicationContext)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkg = event.packageName?.toString().orEmpty()
        if (pkg !in GOOGLE_HOMES) return
        if (!replaceGoogleHome(this)) return
        // Une fois par seconde au plus (l'accueil Google envoie plusieurs événements en s'ouvrant).
        val now = SystemClock.elapsedRealtime()
        if (now - lastSwap < 1000L) return
        lastSwap = now
        try {
            startActivity(
                Intent(this, KaonaHome::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            )
        } catch (_: Exception) {}
    }

    override fun onInterrupt() {}

    companion object {
        // L'accueil de Google TV (et celui d'Android TV, plus ancien).
        private val GOOGLE_HOMES = setOf("com.google.android.apps.tv.launcherx", "com.google.android.tvlauncher")

        fun replaceGoogleHome(ctx: Context): Boolean =
            ctx.getSharedPreferences("kaona_home", Context.MODE_PRIVATE).getBoolean("replace_google", false)

        fun setReplaceGoogleHome(ctx: Context, on: Boolean) {
            ctx.getSharedPreferences("kaona_home", Context.MODE_PRIVATE).edit().putBoolean("replace_google", on).apply()
        }

        /** Le service est-il activé dans Paramètres → Accessibilité ? */
        fun isEnabled(ctx: Context): Boolean {
            val list = android.provider.Settings.Secure.getString(ctx.contentResolver, android.provider.Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
            return list.split(':').any { it.contains(ctx.packageName) && it.contains("KaonaAccessibilityService") }
        }
    }
}
