package fr.lucasmoreau.kaona.video.android

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.URLEncoder
import java.util.concurrent.Executors

/**
 * La rangée « Reprendre » de l'Accueil Kaona, relue de Jellyfin par la box elle-même, sans que Kaona
 * Video soit ouverte : quand une lecture change sur un autre appareil (Jellyfin l'annonce au service
 * « toujours prêt », message UserDataChanged), la rangée suit. Même format que l'appli
 * (src/app/app.js, syncHomeItems) : « Reprendre » puis « À suivre », une ligne par série.
 */
object HomeResume {
    private const val TAG = "KaonaHomeResume"
    private val io = Executors.newSingleThreadExecutor()
    @Volatile private var pending = false

    /** Relit les deux listes et réécrit `items` dans home.json (les autres rangées restent). */
    fun refresh(ctx: Context, cfg: JSONObject) {
        if (pending) return
        pending = true
        val app = ctx.applicationContext
        io.execute {
            try {
                val base = cfg.optString("base").trimEnd('/')
                val token = cfg.optString("token")
                val userId = cfg.optString("userId")
                val serverId = cfg.optString("serverId")
                if (!base.startsWith("http") || token.isEmpty() || userId.isEmpty() || serverId.isEmpty()) return@execute
                val fields = "&Fields=ParentId,SeriesPrimaryImage&EnableImageTypes=Primary,Backdrop,Thumb&ImageTypeLimit=1"
                val u = URLEncoder.encode(userId, "UTF-8")
                val resume = get("$base/UserItems/Resume?userId=$u&Limit=12&MediaTypes=Video$fields", token)
                    ?: get("$base/Users/$u/Items/Resume?Limit=12&MediaTypes=Video$fields", token)
                val nextUp = get("$base/Shows/NextUp?userId=$u&Limit=12$fields", token)
                if (resume == null && nextUp == null) return@execute
                val seen = HashSet<String>()
                val items = JSONArray()
                for (list in listOf(resume, nextUp)) {
                    val arr = list?.optJSONArray("Items") ?: continue
                    for (i in 0 until arr.length()) {
                        val it = arr.optJSONObject(i) ?: continue
                        val key = it.optString("SeriesId").ifEmpty { it.optString("Id") }
                        if (!seen.add(key)) continue
                        items.put(toHomeItem(base, serverId, it))
                        if (items.length() >= 12) break
                    }
                    if (items.length() >= 12) break
                }
                // Écrit à son tour parmi les listes de la page (KaonaVideoPlayer.onBoxFiles), et seulement si la box
                // garde encore le serveur et le compte du départ : oubliés ou changés pendant la lecture, rien n'est écrit.
                KaonaVideoPlayer.onBoxFiles {
                    if (who(KaonaRemoteService.readConfig(app)) != who(cfg)) return@onBoxFiles
                    val file = File(app.filesDir, KaonaHome.HOME_FILE)
                    val obj = try { JSONObject(file.readText()) } catch (_: Exception) { JSONObject() }
                    if (obj.optJSONArray("items")?.toString() == items.toString()) return@onBoxFiles
                    obj.put("items", items)
                    file.writeText(obj.toString())
                    KaonaHome.reloadIfShown()
                }
            } catch (e: Exception) {
                Log.w(TAG, "Reprendre illisible : ${e.message}")
            } finally {
                pending = false
            }
        }
    }

    // Le serveur et le compte d'une configuration ; null quand la box n'en garde plus.
    private fun who(cfg: JSONObject?): List<String>? =
        cfg?.let { c -> listOf("base", "token", "userId", "serverId").map { c.optString(it) } }

    private fun get(url: String, token: String): JSONObject? =
        read(url, token)?.let { try { JSONObject(it) } catch (_: Exception) { null } }

    /** Le texte d'une adresse du serveur, ou null ; ses redirections : OwnHost.kt. */
    internal fun read(url: String, token: String): String? =
        OwnHost.ask(url, mapOf("X-Emby-Token" to token))?.takeIf { it.ok }?.text

    // Comme mapItem de src/sources/jellyfin.js, pour les seuls champs de la rangée.
    private fun toHomeItem(base: String, serverId: String, it: JSONObject): JSONObject {
        val id = it.optString("Id")
        val isEp = it.optString("Type") == "Episode"
        val tags = it.optJSONObject("ImageTags")
        val epThumb = if (isEp && tags?.has("Primary") == true) "$base/Items/$id/Images/Primary?tag=${tags.optString("Primary")}&maxWidth=420&quality=90" else ""
        val backdrop = when {
            isEp && it.optString("ParentBackdropItemId").isNotEmpty() && (it.optJSONArray("ParentBackdropImageTags")?.length() ?: 0) > 0 ->
                "$base/Items/${it.optString("ParentBackdropItemId")}/Images/Backdrop/0?tag=${it.optJSONArray("ParentBackdropImageTags")!!.optString(0)}&maxWidth=1920&quality=85"
            isEp && it.optString("SeriesId").isNotEmpty() -> "$base/Items/${it.optString("SeriesId")}/Images/Backdrop/0?maxWidth=1920&quality=85"
            (it.optJSONArray("BackdropImageTags")?.length() ?: 0) > 0 ->
                "$base/Items/$id/Images/Backdrop/0?tag=${it.optJSONArray("BackdropImageTags")!!.optString(0)}&maxWidth=1920&quality=85"
            else -> ""
        }
        val poster = if (tags?.has("Primary") == true && !isEp) "$base/Items/$id/Images/Primary?tag=${tags.optString("Primary")}&maxWidth=480&quality=90" else ""
        val season = it.optInt("ParentIndexNumber", 0)
        val episode = it.optInt("IndexNumber", 0)
        val sub = if (isEp) {
            listOf(if (season > 0 || episode > 0) "S${if (season > 0) season else 1} · É${if (episode > 0) episode else 1}" else "", it.optString("Name"))
                .filter { s -> s.isNotEmpty() }.joinToString(" · ")
        } else {
            it.optInt("ProductionYear", 0).let { y -> if (y > 0) y.toString() else "" }
        }
        val played = it.optJSONObject("UserData")?.optDouble("PlayedPercentage", 0.0) ?: 0.0
        return JSONObject()
            .put("route", "#/play/$serverId/$id")
            .put("title", if (isEp && it.optString("SeriesName").isNotEmpty()) it.optString("SeriesName") else it.optString("Name"))
            .put("sub", sub)
            .put("image", epThumb.ifEmpty { backdrop.ifEmpty { poster } })
            .put("backdrop", backdrop)
            .put("progress", Math.round(if (played.isNaN()) 0.0 else played))
    }
}
