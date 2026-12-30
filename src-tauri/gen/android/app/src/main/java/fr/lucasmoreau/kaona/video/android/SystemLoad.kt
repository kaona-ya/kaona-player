package fr.lucasmoreau.kaona.video.android

import android.app.ActivityManager
import android.content.Context
import android.os.Process
import android.os.SystemClock
import org.json.JSONObject
import java.io.File

/**
 * La charge de la box, pour « Signal et diagnostic » (lecteur, Accueil Kaona, Réglages) : ce qu'Android
 * laisse lire à une appli.
 *  - cpu : l'utilisation de tout le processeur (/proc/stat), quand Android la donne (souvent refusée) ;
 *  - app : celle de Kaona Video seul (son temps de calcul) ;
 *  - freq : la fréquence moyenne des cœurs, rapportée à leur maximum (une box qui force monte vers 100 %) ;
 *  - memFree / memTotal : la mémoire vive, en Mo.
 * Chaque mesure compare avec la précédente : appelée toutes les secondes environ.
 */
object SystemLoad {
    private var lastTotal = 0L
    private var lastIdle = 0L
    private var lastAppCpuMs = 0L
    private var lastWallMs = 0L
    private val cores = Runtime.getRuntime().availableProcessors().coerceAtLeast(1)

    private fun readLong(path: String): Long? = try { File(path).readText().trim().toLong() } catch (_: Exception) { null }

    @Synchronized
    fun sample(ctx: Context?): JSONObject {
        val o = JSONObject().put("cores", cores)
        // Tout le processeur : la première ligne de /proc/stat.
        try {
            val f = File("/proc/stat").bufferedReader().use { it.readLine() }.trim().split(Regex("\\s+")).drop(1).map { it.toLong() }
            val idle = f[3] + f.getOrElse(4) { 0L }
            val total = f.sum()
            if (lastTotal > 0 && total > lastTotal) {
                o.put("cpu", ((1.0 - (idle - lastIdle).toDouble() / (total - lastTotal)) * 100).coerceIn(0.0, 100.0).toInt())
            }
            lastTotal = total
            lastIdle = idle
        } catch (_: Exception) {
            // Refusé par Android : seulement Kaona.
        }
        // Kaona seul : son temps de calcul depuis la dernière mesure, sur tous les cœurs.
        val now = SystemClock.elapsedRealtime()
        val appMs = Process.getElapsedCpuTime()
        if (lastWallMs > 0 && now > lastWallMs) {
            o.put("app", (((appMs - lastAppCpuMs).toDouble() / ((now - lastWallMs) * cores)) * 100).coerceIn(0.0, 100.0).toInt())
        }
        lastAppCpuMs = appMs
        lastWallMs = now
        // La fréquence des cœurs, rapportée à leur maximum.
        var cur = 0L
        var max = 0L
        for (i in 0 until cores) {
            val c = readLong("/sys/devices/system/cpu/cpu$i/cpufreq/scaling_cur_freq") ?: continue
            val m = readLong("/sys/devices/system/cpu/cpu$i/cpufreq/cpuinfo_max_freq") ?: continue
            cur += c
            max += m
        }
        if (max > 0) {
            o.put("freq", (cur * 100 / max).toInt())
            o.put("freqMhz", (cur / cores / 1000).toInt())
        }
        // La mémoire vive.
        try {
            val am = ctx?.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            if (am != null) {
                val mi = ActivityManager.MemoryInfo()
                am.getMemoryInfo(mi)
                o.put("memFree", (mi.availMem / 1_048_576).toInt())
                o.put("memTotal", (mi.totalMem / 1_048_576).toInt())
            }
        } catch (_: Exception) {}
        return o
    }

    /** Une ligne lisible : « Processeur 34 % · Kaona 6 % · Fréquence 62 % (1 560 MHz) · Mémoire 1 120 / 1 980 Mo libres ». */
    fun label(o: JSONObject): String {
        val parts = mutableListOf<String>()
        if (o.has("cpu")) parts.add("Processeur ${o.getInt("cpu")} %")
        if (o.has("app")) parts.add("Kaolu ${o.getInt("app")} %")
        if (o.has("freq")) parts.add("Fréquence ${o.getInt("freq")} % (${o.optInt("freqMhz")} MHz)")
        if (o.has("memFree")) parts.add("Mémoire ${o.getInt("memFree")} / ${o.getInt("memTotal")} Mo libres")
        return if (parts.isEmpty()) "Mesure en cours…" else parts.joinToString(" · ")
    }
}
