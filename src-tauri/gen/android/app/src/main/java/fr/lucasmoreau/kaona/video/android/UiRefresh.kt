package fr.lucasmoreau.kaona.video.android

import android.app.Activity
import android.content.Context
import android.view.Display

/**
 * La fréquence de l'image pour l'interface de Kaona Video et de l'Accueil Kaona (préférence
 * « ui_hz » de « kaona_display ») :
 * - « auto » (par défaut) : la plus haute fréquence sans changer de définition (4K à 120 Hz si la box
 *   et la télé le font ; sinon rien ne change) ;
 * - « fluid » : la plus haute fréquence, quitte à baisser la définition (1080p à 120 Hz quand la box
 *   ne fait pas mieux en 4K) : la télé change de signal, d'où un écran noir d'une ou deux secondes en
 *   entrant et en sortant ;
 * - « system » : le mode de la box, sans rien demander.
 * Pendant un film, le lecteur (Auto-Hz) choisit son propre mode, puis rend la main ici.
 */
object UiRefresh {
    private const val PREFS = "kaona_display"

    fun mode(ctx: Context): String =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("ui_hz", "auto") ?: "auto"

    fun setMode(ctx: Context, m: String) {
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("ui_hz", if (m in listOf("auto", "fluid", "system")) m else "auto").apply()
    }

    /** La définition de la box sans demande d'une appli : la plus grande des modes proposés. */
    fun baseSize(display: Display): Pair<Int, Int> {
        val best = display.supportedModes.maxByOrNull { it.physicalWidth * it.physicalHeight }
        return (best?.physicalWidth ?: display.mode.physicalWidth) to (best?.physicalHeight ?: display.mode.physicalHeight)
    }

    /** Le mode voulu pour l'interface, ou 0 (le mode de la box). */
    fun pickModeId(display: Display, mode: String): Int {
        if (mode == "system") return 0
        val modes = display.supportedModes
        val (bw, bh) = baseSize(display)
        val sameSize = modes.filter { it.physicalWidth == bw && it.physicalHeight == bh }
        val pick = when (mode) {
            // Au moins 1080p : la plus haute fréquence, puis la plus grande définition à fréquence égale.
            "fluid" -> modes.filter { it.physicalHeight >= 1080 }
                .maxWithOrNull(compareBy({ Math.round(it.refreshRate) }, { it.physicalWidth * it.physicalHeight }, { it.refreshRate }))
            else -> sameSize.maxByOrNull { it.refreshRate }
        } ?: return 0
        // Rien à gagner sur la fréquence habituelle de cette définition : on ne touche à rien.
        val usual = sameSize.filter { it.refreshRate < 61f }.maxByOrNull { it.refreshRate }?.refreshRate ?: 60f
        return if (pick.refreshRate > usual + 1f) pick.modeId else 0
    }

    /** Applique le mode de l'interface à la fenêtre (hors lecture). */
    fun apply(act: Activity?) {
        val a = act ?: return
        try {
            @Suppress("DEPRECATION")
            val d = a.windowManager.defaultDisplay
            val id = pickModeId(d, mode(a))
            val lp = a.window.attributes
            if (lp.preferredDisplayModeId != id || lp.preferredRefreshRate != 0f) {
                lp.preferredDisplayModeId = id
                lp.preferredRefreshRate = 0f
                a.window.attributes = lp
            }
        } catch (_: Exception) {}
    }

    /** Pour les Réglages : les choix possibles sur cet appareil. */
    fun describe(ctx: Context?): org.json.JSONObject {
        val o = org.json.JSONObject().put("mode", ctx?.let { mode(it) } ?: "auto")
        val a = ctx as? Activity ?: return o
        try {
            @Suppress("DEPRECATION")
            val d = a.windowManager.defaultDisplay
            fun label(id: Int): String {
                val m = d.supportedModes.firstOrNull { it.modeId == id } ?: return ""
                return "${m.physicalWidth} × ${m.physicalHeight} à ${Math.round(m.refreshRate)} Hz"
            }
            val (bw, bh) = baseSize(d)
            val usual = d.supportedModes.filter { it.physicalWidth == bw && it.physicalHeight == bh && it.refreshRate < 61f }.maxByOrNull { it.refreshRate }
            o.put("base", usual?.let { label(it.modeId) } ?: "")
            o.put("auto", label(pickModeId(d, "auto")))
            o.put("fluid", label(pickModeId(d, "fluid")))
            o.put("current", "${d.mode.physicalWidth} × ${d.mode.physicalHeight} à ${Math.round(d.mode.refreshRate)} Hz")
        } catch (_: Exception) {}
        return o
    }
}
