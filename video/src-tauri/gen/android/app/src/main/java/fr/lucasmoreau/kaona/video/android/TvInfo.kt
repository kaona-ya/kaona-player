package fr.lucasmoreau.kaona.video.android

import android.content.Context
import android.hardware.display.DisplayManager
import android.os.Build
import android.view.Display
import org.json.JSONArray
import org.json.JSONObject

/**
 * La télé branchée à la box, telle qu'elle se décrit par le HDMI (EDID) : sa marque (code PNP du
 * fabricant), son nom, son année, ses définitions, ses formats HDR et la luminosité qu'elle annonce.
 * Marche avec n'importe quelle télé, sans réglage. Une LG reliée donne en plus son modèle exact.
 */
object TvInfo {
    fun read(ctx: Context?): JSONObject {
        val o = JSONObject()
        val c = ctx ?: return o
        try {
            val dm = c.getSystemService(DisplayManager::class.java) ?: return o
            val d = dm.getDisplay(Display.DEFAULT_DISPLAY) ?: return o
            if (Build.VERSION.SDK_INT >= 31) {
                d.deviceProductInfo?.let {
                    o.put("name", it.name.orEmpty())
                    o.put("pnp", it.manufacturerPnpId.orEmpty())
                    o.put("productId", it.productId.orEmpty())
                    if (it.modelYear > 0) o.put("modelYear", it.modelYear)
                    if (it.manufactureYear > 0) o.put("manufactureYear", it.manufactureYear)
                }
            }
            val cur = d.mode
            o.put("width", cur.physicalWidth).put("height", cur.physicalHeight).put("hz", Math.round(cur.refreshRate * 1000) / 1000.0)
            // Chaque définition avec sa fréquence la plus haute (la box ne fait pas forcément 120 Hz en 4K).
            val sizes = JSONArray()
            d.supportedModes.groupBy { it.physicalWidth to it.physicalHeight }
                .entries.sortedByDescending { it.key.first * it.key.second }
                .forEach { (k, v) -> sizes.put(JSONObject().put("w", k.first).put("h", k.second).put("hz", Math.round(v.maxOf { it.refreshRate }))) }
            o.put("sizes", sizes)
            @Suppress("DEPRECATION")
            d.hdrCapabilities?.let { caps ->
                val names = JSONArray()
                for (t in caps.supportedHdrTypes) {
                    names.put(
                        when (t) {
                            Display.HdrCapabilities.HDR_TYPE_DOLBY_VISION -> "Dolby Vision"
                            Display.HdrCapabilities.HDR_TYPE_HDR10 -> "HDR10"
                            Display.HdrCapabilities.HDR_TYPE_HLG -> "HLG"
                            Display.HdrCapabilities.HDR_TYPE_HDR10_PLUS -> "HDR10+"
                            else -> "HDR ($t)"
                        }
                    )
                }
                o.put("hdr", names)
                // Valeurs de l'EDID (cd/m², autrement dit nits) ; 0 ou absurde quand la télé ne les donne pas.
                if (caps.desiredMaxLuminance in 50f..10000f) o.put("peakNits", Math.round(caps.desiredMaxLuminance))
                if (caps.desiredMaxAverageLuminance in 20f..10000f) o.put("avgNits", Math.round(caps.desiredMaxAverageLuminance))
                if (caps.desiredMinLuminance > 0f && caps.desiredMinLuminance < 5f) o.put("minNits", caps.desiredMinLuminance.toDouble())
            }
        } catch (_: Exception) {}
        // Une LG reliée : le modèle exact, lu une fois sur la télé (LgTv.fetchModel).
        val lg = c.applicationContext.getSharedPreferences("kaona_lgtv", Context.MODE_PRIVATE).getString("model", "").orEmpty()
        if (lg.isNotEmpty()) o.put("lgModel", lg)
        o.put("lgLinked", LgTv.isLinked(c))
        return o
    }
}
