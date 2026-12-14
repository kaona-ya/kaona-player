package fr.lucasmoreau.kaona.video.android

import android.app.Activity
import android.os.Bundle
import android.widget.Toast

/**
 * La tuile « Mon ordinateur » de l’Accueil Kaona (sa propre bannière, pc_banner) : elle bascule la télé LG
 * sur l'entrée HDMI du PC (LgTv.switchToPc), puis se ferme. Rien à l'écran qu'un petit message.
 * Pour revenir à la box : la tuile Kaona Video, ou l'entrée de la box à la télécommande de la LG.
 */
class PcInputActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Toast.makeText(this, "Passage sur l’ordinateur…", Toast.LENGTH_SHORT).show()
        LgTv.switchToPc(this) { ok, msg ->
            runOnUiThread {
                if (!ok) {
                    val why = if (msg == "busy") "la télé est déjà en train de changer d’entrée" else msg
                    Toast.makeText(this, "Impossible de passer sur l’ordinateur : $why", Toast.LENGTH_LONG).show()
                }
                finish()
            }
        }
    }
}
