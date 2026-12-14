package fr.lucasmoreau.kaona.video.android

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.os.StatFs
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Le boîtier lui-même, pour la carte « Ton boîtier » des Réglages : ce qu'Android laisse lire à une
 * appli, sans droit particulier. La température en degrés n'en fait pas partie (fermée aux applis, et
 * même à adb, sur la box Xiaomi) : Android donne l'état thermique et la marge avant le ralentissement.
 */
object BoxInfo {
    // Les noms commerciaux des boîtiers connus (Build.MODEL n'est qu'un code).
    private val NAMES = mapOf(
        "MiTV-AFMU0" to "Xiaomi TV Box S (3e génération)",
        "MiTV-AESP0" to "Xiaomi TV Box S (2e génération)",
        "MIBOX4" to "Xiaomi Mi Box S",
        "Chromecast" to "Chromecast avec Google TV",
        "SHIELD Android TV" to "NVIDIA Shield TV",
    )

    // Les puces connues, par leur code.
    private val SOCS = mapOf(
        "AMLS905X5M" to "Amlogic S905X5M (4 cœurs Cortex-A55, Mali-G310)",
        "AMLS905X4" to "Amlogic S905X4 (4 cœurs Cortex-A55, Mali-G31)",
        "AMLS905Y4" to "Amlogic S905Y4 (4 cœurs Cortex-A35)",
    )

    private fun readLong(path: String): Long? = try { File(path).readText().trim().toLong() } catch (_: Exception) { null }

    fun read(ctx: Context?): JSONObject {
        val o = JSONObject()
        o.put("model", NAMES[Build.MODEL] ?: "${Build.MANUFACTURER} ${Build.MODEL}".trim())
        o.put("modelCode", Build.MODEL)
        if (Build.VERSION.SDK_INT >= 31) {
            o.put("soc", SOCS[Build.SOC_MODEL] ?: "${Build.SOC_MANUFACTURER} ${Build.SOC_MODEL}".trim())
        }
        o.put("android", Build.VERSION.RELEASE)
        o.put("build", Build.DISPLAY)
        o.put("patch", Build.VERSION.SECURITY_PATCH)
        o.put("uptimeMin", SystemClock.elapsedRealtime() / 60_000)
        // La fréquence de chaque cœur, en MHz, et son maximum.
        val freqs = JSONArray()
        var maxMhz = 0L
        for (i in 0 until Runtime.getRuntime().availableProcessors()) {
            readLong("/sys/devices/system/cpu/cpu$i/cpufreq/scaling_cur_freq")?.let { freqs.put(it / 1000) }
            readLong("/sys/devices/system/cpu/cpu$i/cpufreq/cpuinfo_max_freq")?.let { if (it / 1000 > maxMhz) maxMhz = it / 1000 }
        }
        o.put("coreMhz", freqs).put("maxMhz", maxMhz)
        // Le stockage interne.
        try {
            val st = StatFs(Environment.getDataDirectory().path)
            o.put("diskFree", st.availableBytes / 1_048_576).put("diskTotal", st.totalBytes / 1_048_576)
        } catch (_: Exception) {}
        // La chaleur : l'état (0 normal … 6 arrêt) et la marge avant le ralentissement (1,0 = la limite).
        try {
            val pm = ctx?.getSystemService(Context.POWER_SERVICE) as? PowerManager
            if (pm != null) {
                o.put("thermal", pm.currentThermalStatus)
                if (Build.VERSION.SDK_INT >= 30) {
                    val hr = pm.getThermalHeadroom(10)
                    if (!hr.isNaN()) o.put("headroom", Math.round(hr * 100))
                }
            }
        } catch (_: Exception) {}
        // Le réseau : Wi-Fi ou câble, débit estimé et force du signal.
        try {
            val cm = ctx?.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            val caps = cm?.getNetworkCapabilities(cm.activeNetwork)
            if (caps != null) {
                o.put("net", when {
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Câble Ethernet"
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
                    else -> "Autre"
                })
                o.put("downMbps", caps.linkDownstreamBandwidthKbps / 1000)
                if (Build.VERSION.SDK_INT >= 29 && caps.signalStrength != Int.MIN_VALUE) o.put("signalDbm", caps.signalStrength)
            }
        } catch (_: Exception) {}
        return o
    }
}
