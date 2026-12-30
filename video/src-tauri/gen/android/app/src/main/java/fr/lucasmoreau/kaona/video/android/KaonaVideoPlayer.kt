package fr.lucasmoreau.kaona.video.android

import android.app.Activity
import android.app.PictureInPictureParams
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.InputDevice
import android.view.MotionEvent
import android.util.Rational
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.extractor.Extractor
import androidx.media3.extractor.ExtractorInput
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.ExtractorsFactory
import androidx.media3.extractor.ForwardingTrackOutput
import androidx.media3.extractor.PositionHolder
import androidx.media3.extractor.SeekMap
import androidx.media3.extractor.TrackOutput
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.PlayerView
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Native Android Hardware Video Engine for Kaona Video Player:
 * - Renders 4K HEVC Main10, Dolby Vision (Profiles 5 / 7 / 8.1), HDR10 / HDR10+ / HLG and AV1
 *   via Android MediaCodec onto a hardware SurfaceView placed directly behind the transparent Tauri WebView.
 * - Supports MKV, MP4/fMP4, HLS (.m3u8), DASH, and local offline files.
 * - Exposes a synchronous/asynchronous bridge (`window.KaonaAndroidVideo`) compatible with Kaona's
 *   `mpv_*` host interface (tracks, audio/subtitle switching, Whisper AI external `.srt`, zoom fit/cover,
 *   hardware OLED brightness gesture, immersive landscape fullscreen, and Picture-in-Picture).
 */
@androidx.annotation.OptIn(markerClass = [UnstableApi::class])
object KaonaVideoPlayer {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var activityRef: Activity? = null
    // La dernière mesure de charge (SystemLoad.kt) et quand ; la dernière ligne « KaonaPerf » du journal.
    private var lastLoad = org.json.JSONObject()
    private var lastLoadAt = 0L
    private var lastPerfLogAt = 0L
    private var webViewRef: WebView? = null
    private var playerView: PlayerView? = null
    private var exoPlayer: ExoPlayer? = null

    private var currentUrl: String = ""
    private var externalSubUrls = mutableListOf<String>()
    private var playerVolume: Float = 1.0f
    private var isMuted: Boolean = false
    private var fallbackTriggeredForUrl: String = ""
    private var pendingAid: String = ""
    private var pendingSid: String = ""
    // Sous-titre externe ajouté en cours de lecture (sub-add) : à choisir dès que ses pistes sont là.
    private var pendingSubUrl: String = ""

    @Volatile
    private var matchFrameRateEnabled: Boolean = true
    @Volatile
    private var hintFps: Float = 0f
    @Volatile
    private var appliedFrameRate: Float = 0f
    private var pictureOverlay: PictureOverlay? = null
    // Les sous-titres ASS (animés, panneaux, chansons) rendus par libass, comme mpv sur le PC : positions,
    // polices jointes au MKV, karaokés. Dessinés dans une vue posée dans la SubtitleView, par-dessus la vidéo.
    private var assHandler: io.github.peerless2012.ass.media.AssHandler? = null
    private var assOverlayAttached = false
    // La partie de l'image vraiment à l'écran (largeur, hauteur) : toute l'image en « Format d'origine », moins
    // les bords qui dépassent en « Remplir l'écran ». Les sous-titres (simples et ASS) y sont posés.
    private var subtitleArea: Pair<Int, Int>? = null
    // Le style de Kaona posé sur les ASS (Réglages, Sous-titres) : « kaona » réécrit les styles du fichier
    // (police, couleur, contour, gras, hauteur) avant que libass les lise ; « file » les laisse tels quels.
    private data class AssKaonaStyle(
        val mode: String = "kaona",
        val color: String = "#FFD8DCE6",
        val edge: String = "shadow",
        val font: String = "sans",
        val bold: Boolean = false,
        val size: Int = 100,
        val raise: Int = 0,
    )
    @Volatile
    private var assStyle = AssKaonaStyle()
    // Les polices du système données à libass (clé de police Kaona → nom de famille lu dans le fichier).
    private val assFontFamilies = java.util.concurrent.ConcurrentHashMap<String, String>()
    @Volatile
    private var assFontsLoaded = false
    // Vrai quand l'Auto-Hz vient de demander un autre mode d'écran (la télé change de signal).
    private var hzSwitchPending = false
    // Les nouveaux essais après une erreur réseau, remis à zéro à chaque lecture lancée.
    private var networkRetries = 0
    private var savedDroidLogicMode: String = ""
    private var appliedTargetOutputMode: String = ""
    private var lastFpsSampleTimeMs: Long = 0L
    private var lastRenderedFrameCount: Int = 0
    private var measuredRenderedFps: Double = 0.0

    @Volatile
    private var cachedStateJson: String = defaultStateJson()

    @Volatile
    private var insetsCss: String = ""

    @Volatile
    private var isTvMode: Boolean = false

    // Ce qui a le focus dans la page, pour la télécommande : "text" (champ de saisie),
    // "select" (liste déroulante) ou "" (bouton, carte…). Posé par src/app/tv.js.
    @Volatile
    var fieldFocus: String = ""

    // Une page à ouvrir (écran de veille → fiche du film). La page la prend par takePendingRoute(),
    // tout de suite si elle est chargée, sinon à son démarrage (src/app/app.js, syncScreensaver).
    @Volatile private var pendingRoute: String = ""
    // Les adresses qu'un écran de la box (écran de veille, Accueil Kaona) peut ouvrir : une fiche Jellyfin,
    // sa lecture reprise (#/play), un film de TMDB (#/film, « Prochainement »), et quelques pages.
    private val ROUTE_PATTERN = Regex("^#/(item|play)/[A-Za-z0-9._:-]{1,80}/[A-Za-z0-9-]{1,64}$|^#/film/[0-9]{1,9}$|^#/(hebdo|maj|settings|favorites|movies|series|animes|search|resume|pour-vous|offline)$")

    // --- « Kaona toujours prêt » (KaonaRemoteService) : les ordres de Jellyfin vers la page ---------
    @Volatile private var pendingRemote: String = ""
    private const val FLUSH_REMOTE_JS =
        "(function(){ try { var n = window.KaonaAndroidVideo; if (!n || !window.__kaonaRemoteMessage) return; var m = n.takePendingRemote(); if (m) window.__kaonaRemoteMessage(m); } catch(e){} })()"

    fun deliverRemoteMessage(text: String) {
        mainHandler.post {
            webViewRef?.evaluateJavascript(
                "(function(){ try { window.__kaonaRemoteMessage && window.__kaonaRemoteMessage(" + org.json.JSONObject.quote(text) + "); } catch(e){} })()",
                null
            )
        }
    }

    // Un « Play » : gardé jusqu'à ce que Kaona soit à l'écran. Lancé appli en arrière-plan, le film
    // démarrait sans image (le son seul) ; la page le prend aussi à son démarrage.
    @Volatile var activityVisible = false

    @Volatile private var pendingRemoteAt = 0L

    fun queueRemoteMessage(text: String) {
        pendingRemote = text
        pendingRemoteAt = android.os.SystemClock.elapsedRealtime()
        if (activityVisible) flushRemote()
    }

    fun flushRemote() {
        mainHandler.post { webViewRef?.evaluateJavascript(FLUSH_REMOTE_JS, null) }
    }

    fun detachWebView(webView: WebView?) {
        if (webViewRef === webView) webViewRef = null
    }

    fun openRoute(route: String) {
        if (!ROUTE_PATTERN.matches(route)) return
        pendingRoute = route
        mainHandler.post {
            webViewRef?.evaluateJavascript(
                "(function(){ try { var n = window.KaonaAndroidVideo; var r = n && n.takePendingRoute(); if (r) location.hash = r; } catch(e){} })()",
                null
            )
        }
    }

    fun setTvMode(tv: Boolean) {
        isTvMode = tv
    }

    fun setWindowInsets(density: Float, top: Int, right: Int, bottom: Int, left: Int, keyboard: Boolean) {
        val d = if (density > 0f) density else 1f
        fun px(v: Int) = "${Math.round(v / d)}px"
        insetsCss = "var s = document.documentElement.style;" +
            "s.setProperty('--k-sa-top', '${px(top)}');" +
            "s.setProperty('--k-sa-right', '${px(right)}');" +
            "s.setProperty('--k-sa-bottom', '${px(bottom)}');" +
            "s.setProperty('--k-sa-left', '${px(left)}');" +
            "document.documentElement.classList.add('os-android');" +
            "document.documentElement.classList.toggle('is-tv', $isTvMode);" +
            "if ($isTvMode) document.documentElement.classList.remove('is-mobile');" +
            "document.documentElement.classList.toggle('is-keyboard', $keyboard);"
        sendWindowInsets()
    }

    fun sendWindowInsets() {
        val js = insetsCss
        if (js.isEmpty()) return
        webViewRef?.let { web ->
            web.post {
                try {
                    web.evaluateJavascript(js, null)
                } catch (_: Exception) {}
            }
        }
    }

    private data class TrackRef(
        val id: Int,
        val trackType: String,
        // 0 : le fichier lui-même ; 1, 2… : les sous-titres externes, dans l'ordre d'externalSubUrls.
        val child: Int,
        val groupIndex: Int,
        val trackIndex: Int,
        val lang: String,
        val title: String,
        val codec: String,
        val channels: Int,
        val isDefault: Boolean,
        val isSelected: Boolean,
    )

    private var currentTrackRefs = listOf<TrackRef>()

    private val pollRunnable = object : Runnable {
        override fun run() {
            refreshStateSnapshot()
            if (exoPlayer != null && playerView?.visibility == View.VISIBLE) {
                mainHandler.postDelayed(this, 250)
            }
        }
    }

    fun attach(activity: Activity, webView: WebView) {
        activityRef = activity
        webViewRef = webView

        val bridge = KaonaVideoBridge()
        webView.addJavascriptInterface(bridge, "KaonaAndroidVideo")
        AppOrders.attach(webView) { name, args ->
            when (name) {
                "setRemoteConfig" -> bridge.setRemoteConfig(args.getString(0))
                "forgetRemote" -> bridge.forgetRemote()
                "tapAt" -> bridge.tapAt(args.getDouble(0).toFloat(), args.getDouble(1).toFloat())
                "downloadAndInstallUpdate" -> bridge.downloadAndInstallUpdate(args.getString(0), args.getString(1))
                "setHomeMode" -> bridge.setHomeMode(args.getString(0))
                "setHomeReplace" -> bridge.setHomeReplace(args.getBoolean(0))
                "setPcTile" -> bridge.setPcTile(args.getBoolean(0))
                "openAccessibilitySettings" -> bridge.openAccessibilitySettings()
                "setUiRefresh" -> bridge.setUiRefresh(args.getString(0))
                "setPictureOverlay" -> bridge.setPictureOverlay(args.getInt(0), args.getInt(1))
                "setTvPicture" -> bridge.setTvPicture(args.getString(0))
                "openKaonaHome" -> bridge.openKaonaHome()
                "setHomeItems" -> bridge.setHomeItems(args.getString(0))
                "setScreensaverItems" -> bridge.setScreensaverItems(args.getString(0))
            }
        }

        // Posté, pas immédiat : Tauri (wry) appelle onWebViewCreate PUIS setContentView(webView),
        // qui vide le contenu de l'écran et en retirerait le lecteur ajouté entre-temps.
        mainHandler.post {
            ensurePlayerViewAttached(activity)
            sendWindowInsets()
            mainHandler.postDelayed({ sendWindowInsets() }, 180)
            mainHandler.postDelayed({ sendWindowInsets() }, 600)
            mainHandler.postDelayed({ sendWindowInsets() }, 1400)
        }
    }

    // Le lecteur (PlayerView, sa SurfaceView) sous la WebView transparente, dans le contenu de l'écran.
    // Remis en place s'il en a été retiré (setContentView de Tauri) : sinon le décodeur peint
    // dans une vue absente de l'écran, et seul le son passe.
    private fun ensurePlayerViewAttached(activity: Activity) {
        val content = activity.findViewById<ViewGroup>(android.R.id.content) ?: return
        val pv = playerView ?: (LayoutInflater.from(activity)
            .inflate(R.layout.kaona_exo_player, content, false) as PlayerView).also { v ->
            v.visibility = View.GONE
            v.subtitleView?.apply {
                setStyle(
                    CaptionStyleCompat(
                        Color.parseColor("#FFD8DCE6"),
                        Color.TRANSPARENT,
                        Color.TRANSPARENT,
                        CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW,
                        Color.parseColor("#E6000000"),
                        null
                    )
                )
                setFixedTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 20f)
            }
            playerView = v
            // Les sous-titres hors du cadre de l'image (media3 les met dedans) : en « Remplir l'écran », ce cadre
            // dépasse de l'écran et les sous-titres du bas, ou les longues lignes, partaient avec les bords coupés.
            // Ils vont dans la couche du dessus, à la place de la partie visible de l'image (placeSubtitles).
            val frame = v.findViewById<AspectRatioFrameLayout>(androidx.media3.ui.R.id.exo_content_frame)
            val sv = v.subtitleView
            val top = v.overlayFrameLayout
            if (frame != null && sv != null && top != null) {
                (sv.parent as? ViewGroup)?.removeView(sv)
                top.addView(sv, android.widget.FrameLayout.LayoutParams(0, 0))
                frame.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> v.post { placeSubtitles() } }
            }
            // Le grain anti-paliers et le voile (PictureOverlay), par-dessus la vidéo.
            pictureOverlay = PictureOverlay(activity).also { o ->
                val p = PictureOverlay.prefs(activity)
                o.set(p.getInt("grain", 0), p.getInt("dim", 0))
                v.addView(o, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            }
            (v.videoSurfaceView as? android.view.SurfaceView)?.holder?.addCallback(object : android.view.SurfaceHolder.Callback {
                override fun surfaceCreated(holder: android.view.SurfaceHolder) {
                    val fps = resolveEffectiveVideoFps()
                    if (fps > 0f) {
                        appliedFrameRate = 0f
                        applyFrameRateMatching(fps)
                    }
                }
                override fun surfaceChanged(holder: android.view.SurfaceHolder, format: Int, width: Int, height: Int) {}
                override fun surfaceDestroyed(holder: android.view.SurfaceHolder) {}
            })
        }
        if (pv.parent !== content) {
            (pv.parent as? ViewGroup)?.removeView(pv)
            content.addView(pv, 0)
            Log.i("KaonaVideo", "lecteur remis à l'écran")
        }
        exoPlayer?.let { if (pv.player !== it) pv.player = it }
        attachAssOverlay()
    }

    // La vue des sous-titres ASS, une seule fois, dès que le lecteur ET la PlayerView existent
    // (l'un ou l'autre peut naître le premier).
    private fun attachAssOverlay() {
        if (assOverlayAttached) return
        val handler = assHandler ?: return
        val sv = playerView?.subtitleView ?: return
        try {
            sv.addView(io.github.peerless2012.ass.media.widget.AssSubtitleView(sv.context, handler))
            assOverlayAttached = true
        } catch (t: Throwable) {
            Log.w("KaonaVideo", "Vue des sous-titres ASS impossible : ${t.message}")
        }
    }

    // Les sous-titres sur la partie visible de l'image : le cadre de l'image (qui peut dépasser de l'écran en
    // « Remplir l'écran ») coupé aux bords du lecteur. libass reçoit cette taille comme celle de la surface :
    // il y pose tout le texte, bas de l'écran compris, au lieu de le dessiner sous les bords coupés.
    private fun placeSubtitles() {
        val v = playerView ?: return
        val sv = v.subtitleView ?: return
        val frame = v.findViewById<View>(androidx.media3.ui.R.id.exo_content_frame) ?: return
        if (sv.parent !== v.overlayFrameLayout) return
        val left = frame.left.coerceAtLeast(0)
        val top = frame.top.coerceAtLeast(0)
        val w = frame.right.coerceAtMost(v.width) - left
        val h = frame.bottom.coerceAtMost(v.height) - top
        if (w <= 0 || h <= 0) return
        val lp = sv.layoutParams as? android.widget.FrameLayout.LayoutParams
        if (lp == null || lp.width != w || lp.height != h || lp.leftMargin != left || lp.topMargin != top) {
            sv.layoutParams = android.widget.FrameLayout.LayoutParams(w, h).apply {
                leftMargin = left
                topMargin = top
            }
        }
        if (subtitleArea != w to h) {
            subtitleArea = w to h
            assHandler?.onSurfaceSizeChanged(w, h)
        }
    }

    // L'APK téléchargée qui attend l'autorisation « installer des applis » (mise à jour dans l'appli).
    @Volatile
    private var pendingInstallApk: File? = null

    private fun launchInstaller(act: Activity, apk: File) {
        val uri = androidx.core.content.FileProvider.getUriForFile(act, act.packageName + ".fileprovider", apk)
        val intent = android.content.Intent(android.content.Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION or android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
        act.startActivity(intent)
    }

    // Retour dans l'appli (MainActivity.onResume) : l'autorisation vient d'être donnée, l'installeur
    // s'ouvre sans avoir à relancer la mise à jour. Pas encore donnée : l'APK attend toujours.
    fun resumePendingInstall(act: Activity) {
        val prefs = act.getSharedPreferences("kaona_update", android.content.Context.MODE_PRIVATE)
        // En mémoire, ou retenu sur le disque si Android a relancé l'appli entre-temps.
        val apk = pendingInstallApk ?: prefs.getString("pending", null)?.let { File(it) } ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !act.packageManager.canRequestPackageInstalls()) return
        pendingInstallApk = null
        prefs.edit().remove("pending").apply()
        if (!apk.isFile || ApkCheck.refusal(act, apk) != null) return
        try {
            launchInstaller(act, apk)
            webViewRef?.let { web -> web.post { try { web.evaluateJavascript("window.__kaonaUpdateResumed && window.__kaonaUpdateResumed()", null) } catch (_: Exception) {} } }
        } catch (t: Throwable) {
            Log.w("KaonaVideo", "Installeur introuvable : ${t.message}")
        }
    }

    /** Le mode de l'interface (UiRefresh), sauf quand un film impose le sien (Auto-Hz). */
    fun applyUiRefreshIfIdle(act: android.app.Activity) {
        if (appliedFrameRate == 0f) UiRefresh.apply(act)
    }

    fun isPlaying(): Boolean {
        return exoPlayer?.isPlaying == true && playerView?.visibility == View.VISIBLE
    }

    fun pauseForBackground() {
        mainHandler.post {
            exoPlayer?.let {
                if (it.playWhenReady) {
                    it.playWhenReady = false
                    refreshStateSnapshot()
                }
            }
            restoreDisplayFrameRate()
        }
    }

    private fun snapToCinemaCadence(rawFps: Double): Float {
        return when {
            rawFps <= 0.0 -> 0f
            rawFps in 23.5..23.988 -> 23.976f
            rawFps in 23.988..24.4 -> 24.0f
            rawFps in 24.6..25.4 -> 25.0f
            rawFps in 29.5..29.985 -> 29.97f
            rawFps in 29.985..30.5 -> 30.0f
            rawFps in 49.5..50.5 -> 50.0f
            rawFps in 59.0..59.97 -> 59.94f
            rawFps in 59.97..60.5 -> 60.0f
            else -> rawFps.toFloat()
        }
    }

    private fun resolveEffectiveVideoFps(): Float {
        val rawFps = exoPlayer?.videoFormat?.frameRate ?: Format.NO_VALUE.toFloat()
        if (rawFps > 0f && rawFps != Format.NO_VALUE.toFloat()) {
            return rawFps
        }
        if (hintFps > 0f) {
            return hintFps
        }
        if (measuredRenderedFps > 15.0) {
            return snapToCinemaCadence(measuredRenderedFps)
        }
        return 23.976f
    }

    // Le mode de sortie HDMI lu par réflexion : l'état est rafraîchi toutes les 250 ms pendant une
    // lecture, on ne relit donc le boîtier qu'au plus toutes les 2 s (ou après un changement de mode).
    private var droidModeCache: Pair<String, String> = "" to ""
    private var droidModeReadAt: Long = 0L
    private var droidSupportList: String? = null

    private fun getDroidLogicOutputMode(activity: Activity?): Pair<String, String> {
        val now = SystemClock.elapsedRealtime()
        // Toutes les 30 s au plus : chaque lecture fait passer le boîtier en revue tous ses modes HDMI
        // (« This TV not Support Dolby Vision… » en boucle), au moment même où le Dolby Vision démarre.
        if (droidModeReadAt > 0L && now - droidModeReadAt < 30_000L) return droidModeCache
        droidModeCache = readDroidLogicOutputMode(activity)
        droidModeReadAt = now
        return droidModeCache
    }

    private fun readDroidLogicOutputMode(activity: Activity?): Pair<String, String> {
        val act = activity ?: return "" to ""
        return try {
            val cls = Class.forName("com.droidlogic.app.OutputModeManager")
            val mgr = try {
                cls.getMethod("getInstance", android.content.Context::class.java).invoke(null, act.applicationContext)
            } catch (_: Exception) {
                cls.getConstructor(android.content.Context::class.java).newInstance(act.applicationContext)
            }
            val cur = (cls.getMethod("getCurrentOutputMode").invoke(mgr) as? String).orEmpty().trim()
            // La liste des modes de la télé ne change pas pendant une lecture : lue une seule fois.
            val list = droidSupportList ?: try {
                (cls.getMethod("getHdmiSupportList").invoke(mgr) as? String).orEmpty().trim()
            } catch (_: Exception) {
                ""
            }.also { droidSupportList = it }
            cur to list
        } catch (_: Throwable) {
            // Pas un boîtier Amlogic, ou bibliothèque système absente (y compris une Error de liaison).
            "" to ""
        }
    }

    private fun setDroidLogicOutputMode(activity: Activity?, mode: String): Boolean {
        val act = activity ?: return false
        if (mode.isEmpty()) return false
        return try {
            val cls = Class.forName("com.droidlogic.app.OutputModeManager")
            val mgr = try {
                cls.getMethod("getInstance", android.content.Context::class.java).invoke(null, act.applicationContext)
            } catch (_: Exception) {
                cls.getConstructor(android.content.Context::class.java).newInstance(act.applicationContext)
            }
            try {
                cls.getMethod("setBestMode", String::class.java).invoke(mgr, mode)
            } catch (_: Exception) {
                cls.getMethod("setOutputMode", String::class.java).invoke(mgr, mode)
            }
            Log.i("KaonaVideo", "DroidLogic HDMI output mode switched to $mode")
            droidModeReadAt = 0L
            true
        } catch (e: Throwable) {
            Log.w("KaonaVideo", "Could not switch DroidLogic HDMI mode to $mode: ${e.message}")
            false
        }
    }

    // Surface.setFrameRate avec stratégie (3 arguments) n'existe que depuis Android 12 (API 31) ; le
    // boîtier Xiaomi est sous Android 11, qui n'a que la version à 2 arguments. L'appeler quand même
    // tuait l'appli à chaque lancement de film (NoSuchMethodError : une Error, que `catch (Exception)`
    // ne rattrape pas). D'où le choix selon la version, et Throwable.
    private fun setSurfaceFrameRate(surface: android.view.Surface, fps: Float): Boolean {
        return try {
            when {
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> {
                    surface.setFrameRate(
                        fps,
                        android.view.Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE,
                        android.view.Surface.CHANGE_FRAME_RATE_ALWAYS
                    )
                    true
                }
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.R -> {
                    surface.setFrameRate(fps, android.view.Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE)
                    true
                }
                else -> false
            }
        } catch (t: Throwable) {
            Log.w("KaonaVideo", "Surface.setFrameRate impossible : ${t.message}")
            false
        }
    }

    private val USE_DROIDLOGIC_MODE = false

    // La fréquence déjà choisie pour cette lecture (remise à zéro à chaque film, play()).
    private var tvAppliedFps = 0f

    private fun applyFrameRateMatching(fps: Float) {
        if (!matchFrameRateEnabled || fps <= 0f) return
        val act = activityRef ?: return
        val targetFps = snapToCinemaCadence(fps.toDouble()).takeIf { it > 0f } ?: fps
        // Sur la TV, une seule fréquence par lecture : Jellyfin annonce 23,976, le décodeur arrondit à 24,0
        // une demi-seconde plus tard. Les deux changements (plus le retour à 60 Hz que le Dolby Vision de
        // la box impose entre les deux) faisaient perdre l'image à la LG au premier essai (Avatar, 6 nov.).
        if (isTvMode && tvAppliedFps > 0f && kotlin.math.abs(targetFps - tvAppliedFps) < 0.1f) return
        if (isTvMode) tvAppliedFps = targetFps

        // 1. Android 11+ (API 30+) Surface.setFrameRate (CHANGE_FRAME_RATE_ALWAYS for HDMI TVs)
        var surfaceApplied = false
        // Sur une TV, un seul changement de mode (2, ci-dessous) : la surface, puis DroidLogic, puis le mode
        // préféré enchaînaient jusqu'à quatre changements de signal HDMI en une seconde, au moment où le
        // Dolby Vision démarrait ; la LG C3 perdait alors l'image (écran noir, son présent).
        val sv = playerView?.videoSurfaceView as? android.view.SurfaceView
        val surface = sv?.holder?.surface
        if (!isTvMode && surface != null && surface.isValid) {
            surfaceApplied = setSurfaceFrameRate(surface, targetFps)
        }

        // 2. WindowManager preferredRefreshRate & preferredDisplayModeId
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                @Suppress("DEPRECATION")
                val disp = act.windowManager.defaultDisplay
                val curModeId = disp.mode.modeId
                // La définition de la box, pas celle du moment : l'interface peut être en 1080p à 120 Hz
                // (UiRefresh, « fluid ») alors qu'un film 4K doit sortir en 4K.
                val (baseW, baseH) = UiRefresh.baseSize(disp)
                // Le mode le PLUS proche, pas le premier « proche » : la box liste 23,976 Hz avant 24,000 Hz, et
                // un film à 24,000 images par seconde sortait à 23,976 Hz (une image sautée toutes les 42 s,
                // mesuré sur Andor le 10 nov.). Pareil pour 29,97 et 30, 59,94 et 60.
                val sameSize = disp.supportedModes.filter { it.physicalWidth == baseW && it.physicalHeight == baseH }
                fun nearest(hz: Float, tolerance: Float) = sameSize
                    .filter { kotlin.math.abs(it.refreshRate - hz) < tolerance }
                    .minByOrNull { kotlin.math.abs(it.refreshRate - hz) }
                val match = nearest(targetFps, 0.25f) ?: nearest(targetFps * 2f, 0.35f)
                if (match != null) {
                    Log.i("KaonaVideo", "Mode d'écran choisi pour ${targetFps} i/s : ${match.physicalWidth}x${match.physicalHeight} à ${match.refreshRate} Hz")
                }
                val lp = act.window.attributes
                var changed = false
                if (kotlin.math.abs(lp.preferredRefreshRate - targetFps) > 0.05f) {
                    lp.preferredRefreshRate = targetFps
                    changed = true
                }
                if (match != null && lp.preferredDisplayModeId != match.modeId) {
                    lp.preferredDisplayModeId = match.modeId
                    changed = true
                    // La télé va changer de signal : le lancement attend qu'elle se recale (voir plus bas).
                    if (match.modeId != curModeId) hzSwitchPending = true
                }
                if (changed) {
                    act.window.attributes = lp
                }
            } catch (_: Exception) {}
        }

        // 3. Amlogic DroidLogic OutputModeManager : coupé (refusé sur la box Xiaomi 3e génération, et un
        // changement de mode de plus pendant le démarrage du Dolby Vision). Le mode préféré (2) suffit.
        if (isTvMode && USE_DROIDLOGIC_MODE) {
            val (curMode, supportList) = getDroidLogicOutputMode(act)
            val effectiveCur = curMode.ifEmpty { "2160p60hz" }
            val prefix = when {
                effectiveCur.startsWith("2160p") -> "2160p"
                effectiveCur.startsWith("1080p") -> "1080p"
                effectiveCur.startsWith("720p") -> "720p"
                else -> "2160p"
            }
            val supportedSet = if (supportList.isNotEmpty()) {
                supportList.split(',').map { it.trim() }.toSet()
            } else {
                emptySet()
            }
            val targetMode = when {
                targetFps in 23.5f..24.4f -> "${prefix}24hz"
                targetFps in 24.8f..25.3f -> if (supportedSet.isEmpty() || supportedSet.contains("${prefix}50hz")) "${prefix}50hz" else "${prefix}25hz"
                targetFps in 49.5f..50.5f -> "${prefix}50hz"
                targetFps in 29.5f..30.5f || targetFps in 59.0f..60.5f -> "${prefix}60hz"
                else -> ""
            }
            if (targetMode.isNotEmpty() && (supportedSet.isEmpty() || supportedSet.contains(targetMode)) && effectiveCur != targetMode && appliedTargetOutputMode != targetMode) {
                if (savedDroidLogicMode.isEmpty()) {
                    savedDroidLogicMode = effectiveCur
                }
                appliedTargetOutputMode = targetMode
                setDroidLogicOutputMode(act, targetMode)
            }
        }

        if (kotlin.math.abs(appliedFrameRate - targetFps) > 0.01f) {
            appliedFrameRate = targetFps
            Log.i("KaonaVideo", "Frame rate matching applied: target=${targetFps}fps (surface=$surfaceApplied)")
        }
    }

    private fun restoreDisplayFrameRate() {
        val act = activityRef ?: return
        appliedFrameRate = 0f
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                val sv = playerView?.videoSurfaceView as? android.view.SurfaceView
                val surface = sv?.holder?.surface
                if (surface != null && surface.isValid) {
                    surface.setFrameRate(0f, android.view.Surface.FRAME_RATE_COMPATIBILITY_DEFAULT)
                }
            } catch (_: Throwable) {}
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                val lp = act.window.attributes
                if (lp.preferredDisplayModeId != 0 || lp.preferredRefreshRate != 0f) {
                    lp.preferredDisplayModeId = 0
                    lp.preferredRefreshRate = 0f
                    act.window.attributes = lp
                }
            } catch (_: Exception) {}
            // Puis le mode de l'interface (la fréquence la plus haute, selon le réglage).
            UiRefresh.apply(act)
        }
        if (savedDroidLogicMode.isNotEmpty()) {
            val toRestore = savedDroidLogicMode
            savedDroidLogicMode = ""
            appliedTargetOutputMode = ""
            val (curMode, _) = getDroidLogicOutputMode(act)
            if (curMode != toRestore) {
                setDroidLogicOutputMode(act, toRestore)
            }
        }
    }

    /** La fréquence de l'écran en ce moment (le mode actif d'Android), 0 si elle ne se lit pas. */
    private fun screenHzNow(): Float = try {
        @Suppress("DEPRECATION")
        val disp = activityRef?.windowManager?.defaultDisplay
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) disp?.mode?.refreshRate ?: 0f else disp?.refreshRate ?: 0f
    } catch (_: Throwable) {
        0f
    }

    private fun queryDisplayHdr(isVideoDv: Boolean, videoHdrType: String): JSONObject {
        val act = activityRef
        @Suppress("DEPRECATION")
        val disp = act?.windowManager?.defaultDisplay
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) disp?.mode else null
        val displayHz = (mode?.refreshRate ?: disp?.refreshRate ?: 60f).toDouble()
        val (droidMode, _) = if (isTvMode) getDroidLogicOutputMode(act) else ("" to "")

        val activeMatchedHz = if (matchFrameRateEnabled && appliedFrameRate > 0f && playerView?.visibility == View.VISIBLE) {
            appliedFrameRate.toDouble()
        } else {
            0.0
        }
        // La fréquence RÉELLE de l'écran (Display.mode), pas celle demandée : si un changement échoue ou tombe
        // sur un mode voisin, l'affichage le dit (10 nov. : « 24 Hz » affiché pour un écran à 23,976 Hz).
        // Le mode DroidLogic ne sert plus qu'aux vieux boîtiers dont Android reste à 60 Hz quand le HDMI change.
        val androidAt60 = kotlin.math.abs(displayHz - 60.0) < 0.6
        val rawHz = when {
            androidAt60 && droidMode.endsWith("24hz", ignoreCase = true) -> 23.976
            androidAt60 && droidMode.endsWith("25hz", ignoreCase = true) -> 25.0
            androidAt60 && droidMode.endsWith("30hz", ignoreCase = true) -> 30.0
            androidAt60 && droidMode.endsWith("50hz", ignoreCase = true) -> 50.0
            else -> displayHz
        }
        val refreshHz = kotlin.math.round(rawHz * 1000.0) / 1000.0

        val hdrTypes = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            disp?.hdrCapabilities?.supportedHdrTypes ?: IntArray(0)
        } else {
            IntArray(0)
        }
        val tvSupportsDv = hdrTypes.contains(1) // HDR_TYPE_DOLBY_VISION = 1
        val tvSupportsHdr10 = hdrTypes.contains(2) // HDR_TYPE_HDR10 = 2
        val tvSupportsHlg = hdrTypes.contains(3) // HDR_TYPE_HLG = 3
        val tvSupportsHdr10Plus = hdrTypes.contains(4) // HDR_TYPE_HDR10_PLUS = 4
        val tvSupportsAnyHdr = hdrTypes.isNotEmpty()

        val hzTag = "${kotlin.math.round(refreshHz).toInt()}hz"
        val resMode = if (droidMode.isNotEmpty()) {
            if (activeMatchedHz > 0.0) {
                droidMode.replace(Regex("\\d+hz$", RegexOption.IGNORE_CASE), hzTag)
            } else {
                droidMode
            }
        } else if (mode != null && mode.physicalWidth > 0) {
            if (isTvMode && mode.physicalHeight >= 2160) {
                "2160p$hzTag"
            } else {
                "${mode.physicalWidth}×${mode.physicalHeight}"
            }
        } else {
            ""
        }

        val enabled = isVideoDv || videoHdrType != "SDR" || tvSupportsDv || tvSupportsHdr10
        val bits = when {
            isVideoDv || tvSupportsDv -> 12
            videoHdrType != "SDR" || tvSupportsAnyHdr -> 10
            else -> 8
        }
        val modeLabel = when {
            isVideoDv -> "Dolby Vision HDMI (12 bits)"
            videoHdrType == "HDR10+" && tvSupportsHdr10Plus -> "HDR10+ HDMI (10 bits)"
            videoHdrType == "HDR10" || videoHdrType == "HDR10+" -> "HDR10 HDMI (10 bits)"
            videoHdrType == "HLG" && tvSupportsHlg -> "HLG HDMI (10 bits)"
            tvSupportsDv -> "Dolby Vision HDMI actif (12 bits)"
            tvSupportsHdr10 -> "HDR10 HDMI actif (10 bits)"
            else -> "SDR (8 bits)"
        }

        return JSONObject()
            .put("supported", tvSupportsAnyHdr || isVideoDv)
            .put("enabled", enabled)
            .put("bitsPerChannel", bits)
            .put("refreshHz", refreshHz)
            .put("modeLabel", modeLabel)
            .put("outputMode", resMode)
    }

    private fun ensurePlayer(activity: Activity): ExoPlayer {
        exoPlayer?.let { return it }

        val httpFactory = DefaultHttpDataSource.Factory()
            .setUserAgent("KaonaVideoPlayer/${BuildConfig.VERSION_NAME} (Android; MediaCodec Dolby Vision)")
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(20_000)
        val dataSourceFactory = DefaultDataSource.Factory(activity.applicationContext, httpFactory)

        val isEmulator = Build.FINGERPRINT.contains("generic", ignoreCase = true) ||
            Build.FINGERPRINT.contains("emu", ignoreCase = true) ||
            Build.MODEL.contains("sdk_google_atv", ignoreCase = true) ||
            Build.HARDWARE.contains("ranchu", ignoreCase = true) ||
            Build.HARDWARE.contains("goldfish", ignoreCase = true)

        // Les décodeurs de l'appareil d'abord, puis l'extension FFmpeg de Media3 en secours (son seulement : DTS,
        // TrueHD, Dolby… ; EXTENSION_RENDERER_MODE_ON la charge par réflexion). Rien ne décode plus l'image en
        // logiciel : un format d'image sans décodeur passe par le lecteur réseau (checkVideoSupportOrFallback).
        val renderersFactory = run {
            object : DefaultRenderersFactory(activity.applicationContext) {
                // Le mode nuit (NightMode.kt) : son compresseur dans la chaîne du son décodé, et un récepteur qui
                // refuse le son compressé (Dolby, DTS) tant qu'il est allumé, pour que la box le décode.
                override fun buildAudioSink(
                    context: android.content.Context,
                    enableFloatOutput: Boolean,
                    enableAudioTrackPlaybackParams: Boolean,
                ): androidx.media3.exoplayer.audio.AudioSink? {
                    val build = { forced: Boolean ->
                        // « Envoyer le son tel quel » (SoundPassthrough.kt) : le Dolby comme si l'écran l'annonçait.
                        // Sans contexte : avec un contexte, media3 1.8 ignore setAudioCapabilities et lit les
                        // capacités annoncées par l'écran (DefaultAudioSink : audioCapabilities = context ? null : …).
                        @Suppress("DEPRECATION")
                        val b = if (forced) {
                            androidx.media3.exoplayer.audio.DefaultAudioSink.Builder()
                                .setAudioCapabilities(SoundPassthrough.forcedCapabilities)
                        } else {
                            androidx.media3.exoplayer.audio.DefaultAudioSink.Builder(context)
                        }
                        b.setEnableFloatOutput(enableFloatOutput)
                            .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
                            .setAudioProcessors(arrayOf<androidx.media3.common.audio.AudioProcessor>(NightMode.processor))
                            .build()
                    }
                    return NightMode.wrap(SwitchableAudioSink(build(false), build(true)))
                }

                override fun getCodecAdapterFactory(): androidx.media3.exoplayer.mediacodec.MediaCodecAdapter.Factory {
                    val delegate = super.getCodecAdapterFactory()
                    return androidx.media3.exoplayer.mediacodec.MediaCodecAdapter.Factory { configuration ->
                        // Ce code tourne sur le fil de lecture d'ExoPlayer : interdiction d'y toucher au lecteur
                        // (exoPlayer.videoFormat via resolveEffectiveVideoFps levait « Player is accessed on the
                        // wrong thread », et AUCUN décodeur vidéo ne démarrait : écran noir pour tous les films).
                        // La cadence vient donc du format du flux, ou de celle annoncée par Jellyfin (hintFps).
                        try {
                            val isVideo = configuration.format.sampleMimeType?.startsWith("video/") == true
                            if (isVideo) {
                                val formatFps = configuration.format.frameRate
                                val fps = if (formatFps > 0f) formatFps else hintFps
                                if (fps > 0f) {
                                    if (!configuration.mediaFormat.containsKey(android.media.MediaFormat.KEY_FRAME_RATE)) {
                                        configuration.mediaFormat.setFloat(android.media.MediaFormat.KEY_FRAME_RATE, fps)
                                    }
                                    Log.i("KaonaVideo", "Configuring video decoder ${configuration.codecInfo.name} with KEY_FRAME_RATE=$fps")
                                    // Sur TV, le changement de mode passe par applyFrameRateMatching seulement.
                                    if (matchFrameRateEnabled && !isTvMode) {
                                        configuration.surface?.let { setSurfaceFrameRate(it, fps) }
                                    }
                                }
                            }
                        } catch (t: Throwable) {
                            Log.w("KaonaVideo", "Réglage de la cadence du décodeur impossible : ${t.message}")
                        }
                        delegate.createAdapter(configuration)
                    }
                }
            }
                .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
                .setEnableDecoderFallback(true)
        }

        val audioAttrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build()

        // libass : OpenGL dans une vue à part (pas d'effet sur la SurfaceView : HDR et Dolby Vision intacts),
        // rendu limité au 1080p (la box sort en 4K, l'interface reste en 1080p).
        val ass = io.github.peerless2012.ass.media.AssHandler(
            io.github.peerless2012.ass.media.type.AssRenderType.OVERLAY_OPEN_GL,
            io.github.peerless2012.ass.media.AssHandlerConfig(maxRenderPixels = 1920 * 1080),
        )
        val assLibParsers = io.github.peerless2012.ass.media.parser.AssSubtitleParserFactory(ass)
        // Avant libass : les styles du fichier réécrits au style de Kaona (si le réglage le demande).
        val assParsers = object : androidx.media3.extractor.text.SubtitleParser.Factory {
            override fun supportsFormat(format: Format): Boolean = assLibParsers.supportsFormat(format)
            override fun getCueReplacementBehavior(format: Format): Int = assLibParsers.getCueReplacementBehavior(format)
            override fun create(format: Format): androidx.media3.extractor.text.SubtitleParser =
                assLibParsers.create(withKaonaAssStyle(ass, format))
        }
        // Le lecteur MKV de libass (polices jointes, pistes ASS) remplace celui de media3, AVANT notre emballage.
        val baseExtractors = DefaultExtractorsFactory().let { f ->
            ExtractorsFactory {
                f.createExtractors().map { e ->
                    if (e is androidx.media3.extractor.mkv.MatroskaExtractor) {
                        io.github.peerless2012.ass.media.extractor.AssMatroskaExtractor(assParsers, ass)
                    } else e
                }.toTypedArray()
            }
        }
        val extractorsFactory = ExtractorsFactory {
            baseExtractors.createExtractors().map { delegate ->
                object : Extractor {
                    override fun sniff(input: ExtractorInput): Boolean = delegate.sniff(input)
                    override fun init(output: ExtractorOutput) {
                        delegate.init(object : ExtractorOutput {
                            override fun track(id: Int, type: Int): TrackOutput {
                                return object : ForwardingTrackOutput(output.track(id, type)) {
                                    override fun format(format: Format) {
                                        var builder: Format.Builder? = null
                                        if (isEmulator && format.sampleMimeType == MimeTypes.VIDEO_DOLBY_VISION) {
                                            builder = (builder ?: format.buildUpon()).setSampleMimeType(MimeTypes.VIDEO_H265)
                                        }
                                        val isVideo = type == C.TRACK_TYPE_VIDEO ||
                                            format.sampleMimeType?.startsWith("video/") == true
                                        if (isVideo && (format.frameRate <= 0f || format.frameRate == Format.NO_VALUE.toFloat())) {
                                            val injectedFps = if (hintFps > 0f) hintFps else 23.976f
                                            builder = (builder ?: format.buildUpon()).setFrameRate(injectedFps)
                                        }
                                        super.format(builder?.build() ?: format)
                                    }
                                }
                            }
                            override fun endTracks() = output.endTracks()
                            override fun seekMap(seekMap: SeekMap) = output.seekMap(seekMap)
                        })
                    }
                    override fun read(input: ExtractorInput, seekPosition: PositionHolder): Int =
                        delegate.read(input, seekPosition)
                    override fun seek(position: Long, timeUs: Long) = delegate.seek(position, timeUs)
                    override fun release() = delegate.release()
                }
            }.toTypedArray()
        }

        val player = ExoPlayer.Builder(
            activity.applicationContext,
            io.github.peerless2012.ass.media.factory.AssRenderersFactory(ass, renderersFactory),
        )
            .setMediaSourceFactory(
                DefaultMediaSourceFactory(dataSourceFactory, extractorsFactory)
                    // Les .ass externes passent aussi par libass ; les autres formats, par media3.
                    .setSubtitleParserFactory(assParsers)
            )
            .build()
            .apply {
                videoChangeFrameRateStrategy = C.VIDEO_CHANGE_FRAME_RATE_STRATEGY_OFF
                // Quel décodeur joue (« ffmpeg… » pour l'extension FFmpeg, « c2.… » pour l'appareil), et si le son
                // part tel quel vers la télé ou l'ampli : au journal KaonaVideo (adb logcat -s KaonaVideo).
                addAnalyticsListener(object : androidx.media3.exoplayer.analytics.AnalyticsListener {
                    override fun onAudioDecoderInitialized(
                        eventTime: androidx.media3.exoplayer.analytics.AnalyticsListener.EventTime,
                        decoderName: String,
                        initializedTimestampMs: Long,
                        initializationDurationMs: Long,
                    ) {
                        Log.i("KaonaVideo", "Décodeur son : $decoderName")
                    }

                    override fun onVideoDecoderInitialized(
                        eventTime: androidx.media3.exoplayer.analytics.AnalyticsListener.EventTime,
                        decoderName: String,
                        initializedTimestampMs: Long,
                        initializationDurationMs: Long,
                    ) {
                        Log.i("KaonaVideo", "Décodeur image : $decoderName")
                    }

                    override fun onAudioInputFormatChanged(
                        eventTime: androidx.media3.exoplayer.analytics.AnalyticsListener.EventTime,
                        format: Format,
                        decoderReuseEvaluation: androidx.media3.exoplayer.DecoderReuseEvaluation?,
                    ) {
                        Log.i("KaonaVideo", "Piste son : ${format.sampleMimeType} ${format.codecs ?: ""} ${format.channelCount} canaux")
                    }

                    override fun onAudioTrackInitialized(
                        eventTime: androidx.media3.exoplayer.analytics.AnalyticsListener.EventTime,
                        audioTrackConfig: androidx.media3.exoplayer.audio.AudioSink.AudioTrackConfig,
                    ) {
                        val pcm = androidx.media3.common.util.Util.isEncodingLinearPcm(audioTrackConfig.encoding)
                        Log.i("KaonaVideo", "Sortie son : ${if (pcm) "décodé ici (PCM)" else "tel quel (encodage ${audioTrackConfig.encoding})"}, mode nuit ${NightMode.on}")
                    }
                })
                setAudioAttributes(audioAttrs, true)
                setHandleAudioBecomingNoisy(true)
                setWakeMode(C.WAKE_MODE_NETWORK)
                addListener(object : Player.Listener {
                    override fun onTracksChanged(tracks: Tracks) {
                        refreshStateSnapshot()
                        checkVideoSupportOrFallback(tracks)
                        checkAudioSupportOrFallback(tracks)
                        if (pendingAid.isNotEmpty() && pendingAid != "auto" && currentTrackRefs.any { it.trackType == "audio" }) {
                            val aidToApply = pendingAid
                            pendingAid = ""
                            selectTrackByTypeAndId("audio", aidToApply)
                        }
                        if (pendingSid.isNotEmpty() && pendingSid != "no" && pendingSid != "auto" && currentTrackRefs.any { it.trackType == "sub" }) {
                            val sidToApply = pendingSid
                            pendingSid = ""
                            selectTrackByTypeAndId("sub", sidToApply)
                        }
                        if (pendingSubUrl.isNotEmpty()) {
                            val child = externalSubUrls.indexOf(pendingSubUrl) + 1
                            val added = currentTrackRefs.firstOrNull { it.trackType == "sub" && it.child == child }
                            if (child > 0 && added != null) {
                                pendingSubUrl = ""
                                selectTrackByTypeAndId("sub", added.id.toString())
                            }
                        }
                        val vFps = resolveEffectiveVideoFps()
                        if (vFps > 0f) {
                            applyFrameRateMatching(vFps)
                        }
                    }

                    override fun onPlaybackStateChanged(playbackState: Int) {
                        refreshStateSnapshot()
                    }

                    override fun onIsPlayingChanged(isPlaying: Boolean) {
                        refreshStateSnapshot()
                    }

                    override fun onVideoSizeChanged(videoSize: VideoSize) {
                        android.util.Log.i("KaonaVideo", "VideoSize changed: ${videoSize.width}x${videoSize.height}")
                        val vFps = resolveEffectiveVideoFps()
                        if (vFps > 0f) {
                            applyFrameRateMatching(vFps)
                        }
                        refreshStateSnapshot()
                    }

                    override fun onPlayerError(error: PlaybackException) {
                        android.util.Log.e("KaonaVideo", "ExoPlayer error: ${error.errorCodeName} on ${redactUrl(currentUrl)}", error)
                        refreshStateSnapshot()
                        // Le son tel quel refusé par la sortie (SoundPassthrough.kt) : le son décodé, à la même seconde.
                        // Le récepteur l'a noté sur le fil de lecture (SwitchableAudioSink) : les questions de format vont
                        // déjà au récepteur normal, la préparation suivante choisit le son décodé.
                        val audioOutputError = error.errorCode == PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED ||
                            error.errorCode == PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED
                        if (audioOutputError && SoundPassthrough.takeJustRefused()) {
                            notifyJsMessage("La sortie refuse le son tel quel : il est décodé par la box")
                            val p = exoPlayer ?: return
                            val pos = p.currentPosition
                            mainHandler.post {
                                if (exoPlayer !== p) return@post
                                p.seekTo(pos)
                                p.prepare()
                                p.playWhenReady = true
                            }
                            return
                        }
                        if (currentUrl.contains("static=true") && fallbackTriggeredForUrl != currentUrl) {
                            fallbackTriggeredForUrl = currentUrl
                            notifyJsFallback("direct_play_error:${error.errorCodeName}")
                            return
                        }
                        // Le serveur ne répond pas (Jellyfin occupé, réseau coupé un instant) : on réessaie
                        // tout seul, trois fois, au même endroit, au lieu de rester arrêté sans rien dire
                        // (passage en 480p : Jellyfin n'avait pas répondu à temps).
                        // La réponse HTTP de Jellyfin, quand il y en a une : 401/403 (session expirée), 404
                        // (fichier remplacé par Radarr) ne se réessaient pas ; 5xx (conversion du lecteur réseau) oui.
                        val http = (error.cause as? androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException)?.responseCode ?: 0
                        val network = (error.errorCode in PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED..PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT ||
                            error.errorCode == PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS ||
                            error.errorCode == PlaybackException.ERROR_CODE_IO_UNSPECIFIED) && http != 401 && http != 403 && http != 404
                        val url = currentUrl
                        if (!network) {
                            notifyJsError(errorCategory(error.errorCode, http), error.errorCodeName, http)
                            return
                        }
                        if (network && networkRetries < 3) {
                            networkRetries++
                            val p = exoPlayer ?: return
                            notifyJsMessage("Le serveur ne répond pas, nouvel essai (${networkRetries}/3)…")
                            mainHandler.postDelayed({
                                if (exoPlayer === p && currentUrl == url) {
                                    p.prepare()
                                    p.playWhenReady = true
                                }
                            }, 2_000L * networkRetries)
                        } else if (network) {
                            notifyJsError(if (http >= 500) "server" else "network", error.errorCodeName, http)
                        }
                    }
                })
            }

        playerView?.player = player
        exoPlayer = player
        ass.init(player)
        // La taille de la surface donnée à libass, c'est celle de la partie visible de l'image (placeSubtitles),
        // pas celle de la SurfaceView, qui dépasse de l'écran en « Remplir l'écran ». Le reste lui est transmis.
        player.removeListener(ass)
        player.addListener(object : Player.Listener {
            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) = ass.onMediaItemTransition(mediaItem, reason)
            override fun onTracksChanged(tracks: Tracks) = ass.onTracksChanged(tracks)
            override fun onVideoSizeChanged(videoSize: VideoSize) = ass.onVideoSizeChanged(videoSize)
        })
        subtitleArea?.let { (w, h) -> ass.onSurfaceSizeChanged(w, h) }
        // La taille de Kaona sur les ASS : l'échelle des polices de libass, posée dès que son rendu existe.
        ass.renderCallback = { r -> r?.setFontScale(assFontScale()) }
        assHandler = ass
        attachAssOverlay()
        return player
    }

    private fun rememberAssStyle(json: String) {
        val o = try { org.json.JSONObject(json) } catch (_: Exception) { return }
        assStyle = AssKaonaStyle(
            mode = if (o.optString("ass", "kaona") == "file") "file" else "kaona",
            color = o.optString("color", "#FFD8DCE6"),
            edge = o.optString("edge", "shadow"),
            font = o.optString("font", "sans"),
            bold = o.optBoolean("bold"),
            size = o.optInt("size", 100),
            raise = o.optInt("raise", 0),
        )
    }

    private fun assFontScale(): Float {
        val st = assStyle
        return if (st.mode == "file") 1f else st.size.coerceIn(50, 250) / 100f
    }

    // Les polices du système (Roboto, Noto Serif, Droid Sans Mono) données une fois à libass, qui n'a pas
    // d'accès aux polices d'Android : on lit leur nom de famille pour l'écrire dans les styles.
    private fun ensureAssFonts(handler: io.github.peerless2012.ass.media.AssHandler) {
        if (assFontsLoaded) return
        assFontsLoaded = true
        val wanted = listOf(
            "sans" to listOf("RobotoStatic-Regular.ttf", "Roboto-Regular.ttf"),
            "serif" to listOf("NotoSerif-Regular.ttf"),
            "serif-bold" to listOf("NotoSerif-Bold.ttf"),
            "mono" to listOf("DroidSansMono.ttf", "CutiveMono.ttf"),
        )
        for ((key, files) in wanted) {
            try {
                val f = files.map { File("/system/fonts", it) }.firstOrNull { it.canRead() } ?: continue
                val data = f.readBytes()
                val family = fontFamilyName(data) ?: continue
                handler.ass.addFont(f.name, data)
                assFontFamilies[key] = family
            } catch (t: Throwable) {
                Log.w("KaonaVideo", "Police $key pour libass impossible : ${t.message}")
            }
        }
        Log.i("KaonaVideo", "Polices des sous-titres ASS : $assFontFamilies")
    }

    // Le nom de famille d'une police TrueType/OpenType (table « name », identifiant 1).
    private fun fontFamilyName(d: ByteArray): String? {
        fun u16(o: Int) = ((d[o].toInt() and 0xFF) shl 8) or (d[o + 1].toInt() and 0xFF)
        fun u32(o: Int) = (u16(o).toLong() shl 16) or u16(o + 2).toLong()
        return try {
            val tables = u16(4)
            var found: String? = null
            for (t in 0 until tables) {
                val rec = 12 + t * 16
                if (String(d, rec, 4, Charsets.ISO_8859_1) != "name") continue
                val off = u32(rec + 8).toInt()
                val count = u16(off + 2)
                val strings = off + u16(off + 4)
                for (i in 0 until count) {
                    val r = off + 6 + i * 12
                    val platform = u16(r)
                    if (u16(r + 6) != 1) continue
                    val len = u16(r + 8)
                    val at = strings + u16(r + 10)
                    if (platform == 3 || platform == 0) return String(d, at, len, Charsets.UTF_16BE)
                    if (platform == 1 && found == null) found = String(d, at, len, Charsets.ISO_8859_1)
                }
            }
            found
        } catch (_: Exception) {
            null
        }
    }

    // Les styles d'une piste ASS réécrits au style de Kaona : police, couleur, contour ou fond, gras, et la
    // hauteur pour les styles posés en bas. Taille relative, placements, marges, angles et balises du texte
    // (génériques, panneaux, karaokés) restent ceux du fichier.
    private fun withKaonaAssStyle(handler: io.github.peerless2012.ass.media.AssHandler, format: Format): Format {
        if (format.sampleMimeType != MimeTypes.TEXT_SSA || format.initializationData.size < 2) return format
        val st = assStyle
        if (st.mode == "file") return format
        return try {
            ensureAssFonts(handler)
            val header = String(format.initializationData[1], Charsets.UTF_8)
            val rewritten = kaonaAssHeader(header, st)
            val init = format.initializationData.toMutableList()
            init[1] = rewritten.toByteArray(Charsets.UTF_8)
            format.buildUpon().setInitializationData(init).build()
        } catch (t: Throwable) {
            Log.w("KaonaVideo", "Style Kaona sur l'ASS impossible : ${t.message}")
            format
        }
    }

    private fun kaonaAssHeader(header: String, st: AssKaonaStyle): String {
        val family = when (st.font) {
            "serif" -> (if (st.bold) assFontFamilies["serif-bold"] else null) ?: assFontFamilies["serif"]
            "mono" -> assFontFamilies["mono"]
            else -> assFontFamilies["sans"]
        } ?: assFontFamilies["sans"]
        // #AARRGGBB (Kaona) → &HAABBGGRR (ASS, alpha inversé : 00 = opaque).
        val argb = st.color.removePrefix("#").padStart(8, 'F').uppercase()
        val alpha = (255 - argb.substring(0, 2).toInt(16)).coerceIn(0, 255)
        val primary = "&H%02X%s%s%s".format(alpha, argb.substring(6, 8), argb.substring(4, 6), argb.substring(2, 4))
        fun num(x: Float) = String.format(java.util.Locale.ROOT, "%.1f", x)
        val lines = header.split("\n").toMutableList()
        var playResY = 288f
        var inStyles = false
        var fields: List<String> = emptyList()
        for (i in lines.indices) {
            val t = lines[i].trim()
            if (t.startsWith("[")) {
                inStyles = t.equals("[V4+ Styles]", true) || t.equals("[V4 Styles]", true)
                continue
            }
            if (t.startsWith("PlayResY:", true)) {
                t.substringAfter(':').trim().toFloatOrNull()?.let { if (it > 0f) playResY = it }
                continue
            }
            if (!inStyles) continue
            if (t.startsWith("Format:", true)) {
                fields = t.substringAfter(':').split(',').map { it.trim().lowercase() }
                continue
            }
            if (!t.startsWith("Style:", true) || fields.isEmpty()) continue
            val v = t.substringAfter(':').split(',', limit = fields.size).map { it.trim() }.toMutableList()
            if (v.size != fields.size) continue
            fun idx(name: String) = fields.indexOf(name)
            fun set(name: String, value: String) { val k = idx(name); if (k >= 0) v[k] = value }
            val size = idx("fontsize").takeIf { it >= 0 }?.let { v[it].toFloatOrNull() } ?: (playResY * 0.06f)
            if (family != null) set("fontname", family)
            set("primarycolour", primary)
            set("bold", if (st.bold) "-1" else "0")
            when (st.edge) {
                "outline" -> {
                    set("borderstyle", "1"); set("outline", num(size * 0.08f)); set("shadow", "0")
                    set("outlinecolour", "&H00000000"); set("backcolour", "&H00000000")
                }
                "box" -> {
                    set("borderstyle", "3"); set("outline", num(size * 0.15f)); set("shadow", "0")
                    set("outlinecolour", "&H4C000000"); set("backcolour", "&H4C000000")
                }
                "none" -> {
                    set("borderstyle", "1"); set("outline", "0"); set("shadow", "0")
                }
                else -> {
                    set("borderstyle", "1"); set("outline", num(size * 0.03f)); set("shadow", num(size * 0.05f))
                    set("outlinecolour", "&H40000000"); set("backcolour", "&H30000000")
                }
            }
            // La hauteur de Kaona, pour les styles posés en bas (alignements 1, 2, 3).
            val align = idx("alignment").takeIf { it >= 0 }?.let { v[it].toIntOrNull() } ?: 2
            if (st.raise > 0 && align in 1..3) {
                val k = idx("marginv")
                if (k >= 0) {
                    val base = v[k].toFloatOrNull() ?: 0f
                    v[k] = Math.round(base + st.raise.coerceIn(0, 10) * playResY * 0.025f).toString()
                }
            }
            lines[i] = "Style: " + v.joinToString(",")
        }
        return lines.joinToString("\n")
    }

    // Le mode nuit change le chemin du son (envoyé tel quel à l'ampli ↔ décodé par la box) : le lecteur se
    // recharge à la même seconde, dans le même état (lecture ou pause).
    private fun reloadForAudioPath() {
        val p = exoPlayer ?: return
        if (p.currentMediaItem == null || p.playbackState == Player.STATE_IDLE || p.playbackState == Player.STATE_ENDED) return
        val pos = p.currentPosition
        val play = p.playWhenReady
        p.stop()
        p.seekTo(pos)
        p.prepare()
        p.playWhenReady = play
    }

    // Le repli par le lecteur réseau (video/src/app/codec-fallback.js), une fois par adresse : un film Jellyfin lu tel quel
    // (static=true) repart en HLS. Sans serveur (hors-ligne, fichier de l'appareil), un message seulement ; un flux
    // déjà préparé par le serveur (HLS) ne se replie pas (le journal suffit).
    private fun requestFallback(reason: String, aid: String?, withoutServer: String) {
        if (fallbackTriggeredForUrl == currentUrl) return
        fallbackTriggeredForUrl = currentUrl
        when {
            currentUrl.contains("static=true") -> notifyJsFallback(reason, aid)
            isLocalUrl(currentUrl) -> notifyJsMessage(withoutServer)
        }
    }

    // Un fichier de l'appareil (hors-ligne, vidéos du téléphone) : rien ne peut le convertir.
    private fun isLocalUrl(url: String): Boolean =
        !url.startsWith("http://", ignoreCase = true) && !url.startsWith("https://", ignoreCase = true)

    // Le son : aucune piste lisible, ou la piste retenue illisible (une DTS à côté d'une E-AC-3 lisible, sans
    // décodeur DTS ni FFmpeg). Une piste choisie à la main passe par selectTrackByTypeAndId.
    private fun checkAudioSupportOrFallback(tracks: Tracks) {
        if (fallbackTriggeredForUrl == currentUrl) return
        val audioGroups = tracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }
        if (audioGroups.isEmpty()) return

        val anySupported = audioGroups.any { group ->
            (0 until group.length).any { idx -> group.isTrackSupported(idx) }
        }
        val chosen = audioGroups.firstOrNull { it.isSelected }
        val chosenUnsupported = chosen != null &&
            (0 until chosen.length).any { idx -> chosen.isTrackSelected(idx) && !chosen.isTrackSupported(idx) }
        if (anySupported && !chosenUnsupported) return
        val g = chosen ?: audioGroups.first()
        val f = g.getTrackFormat(0)
        Log.w("KaonaVideo", "Son sans décodeur : ${f.sampleMimeType} ${f.codecs ?: ""} (${androidx.media3.common.util.Util.getFormatSupportString(g.getTrackSupport(0))}), repli par le NAS")
        requestFallback("audio_codec_unsupported", null, "Son de ce fichier illisible sur cet appareil : sans le serveur, rien ne peut le convertir")
    }

    // L'image : seulement les formats que plus rien ne décode sans décodeur logiciel (MPEG-2, H.264 10 bits),
    // jamais un HEVC ou un Dolby Vision « trop gros » pour l'appareil, qui partiraient réencodés au lecteur réseau pour rien.
    private fun checkVideoSupportOrFallback(tracks: Tracks) {
        if (fallbackTriggeredForUrl == currentUrl) return
        val videoGroups = tracks.groups.filter { it.type == C.TRACK_TYPE_VIDEO }
        if (videoGroups.isEmpty()) return
        if (videoGroups.any { group -> (0 until group.length).any { idx -> group.isTrackSupported(idx) } }) return
        val g = videoGroups.first()
        val f = g.getTrackFormat(0)
        val support = androidx.media3.common.util.Util.getFormatSupportString(g.getTrackSupport(0))
        if (!videoNeedsServer(f)) {
            Log.w("KaonaVideo", "Image sans décodeur annoncé : ${f.sampleMimeType} ${f.codecs ?: ""} ($support), pas de repli")
            return
        }
        Log.w("KaonaVideo", "Image sans décodeur : ${f.sampleMimeType} ${f.codecs ?: ""} ($support), repli par le NAS")
        requestFallback("video_codec_unsupported", null, "Image de ce fichier illisible sur cet appareil (MPEG-2 ou H.264 10 bits) : sans le serveur, rien ne peut la convertir")
    }

    // MPEG-1/2, et le H.264 au-delà de 8 bits (High 10, High 4:2:2, High 4:4:4 : profils 110, 122, 244).
    internal fun videoNeedsServer(format: Format): Boolean {
        val mime = format.sampleMimeType ?: return false
        if (mime == MimeTypes.VIDEO_MPEG2 || mime == MimeTypes.VIDEO_MPEG) return true
        if (mime != MimeTypes.VIDEO_H264) return false
        val codecs = format.codecs?.lowercase().orEmpty()
        val profile = if (codecs.startsWith("avc1.") || codecs.startsWith("avc3.")) codecs.substring(5).take(2).toIntOrNull(16) else null
        if (profile == 110 || profile == 122 || profile == 244) return true
        val bits = format.colorInfo?.lumaBitdepth ?: Format.NO_VALUE
        return bits != Format.NO_VALUE && bits > 8
    }

    // The update server's address, from the build (empty: no update address is accepted).
    private val UPDATE_PREFIX: String get() = BuildConfig.KAONA_UPDATE_PREFIX

    // Une adresse pour le journal, sans clé ni jeton (le lecteur réseau lit le journal de la box par adb).
    fun redactUrl(url: String): String =
        url.replace(Regex("(?i)([?&](api_?key|x-emby-token|token|access_token|PlaySessionId|DeviceId)=)[^&#]*"), "$1…")

    // Un court message à l'écran pendant la lecture (le serveur ne répond pas…).
    private fun notifyJsMessage(text: String) {
        val act = activityRef ?: return
        mainHandler.post { try { android.widget.Toast.makeText(act, text, android.widget.Toast.LENGTH_SHORT).show() } catch (_: Exception) {} }
    }

    // La carte d'erreur du lecteur (src/app/app.js, __kaonaPlaybackError) : une catégorie pensée pour
    // Jellyfin plutôt qu'un code.
    private fun errorCategory(code: Int, http: Int): String = when {
        http == 401 || http == 403 -> "auth"
        http == 404 -> "missing"
        http >= 500 -> "server"
        code in PlaybackException.ERROR_CODE_DECODER_INIT_FAILED..PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED -> "format"
        code in PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED..PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED -> "format"
        code in PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED..PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED -> "audio"
        else -> "unknown"
    }

    private fun notifyJsError(category: String, code: String, http: Int) {
        val web = webViewRef ?: return
        val info = JSONObject().put("category", category).put("code", code).put("http", http).toString()
        web.post {
            web.evaluateJavascript("window.__kaonaPlaybackError && window.__kaonaPlaybackError($info)", null)
        }
    }

    // `aid` : la piste son que le lecteur vient de choisir (numéro de piste du lecteur), à garder dans le flux du lecteur réseau.
    private fun notifyJsFallback(reason: String, aid: String? = null) {
        val web = webViewRef ?: return
        val qReason = JSONObject.quote(reason)
        val detail = JSONObject().apply { if (aid != null) put("aid", aid) }.toString()
        web.post {
            web.evaluateJavascript("window.__kaonaVideoFallback && window.__kaonaVideoFallback($qReason, $detail)", null)
        }
    }

    // L'extension FFmpeg de Media3 (AAR de vendor/media3-ffmpeg) : chargée et sa bibliothèque native lisible.
    private fun ffmpegAvailable(): Boolean = try {
        androidx.media3.decoder.ffmpeg.FfmpegLibrary.isAvailable()
    } catch (_: Throwable) {
        false
    }

    private fun ffmpegDecodes(mime: String): Boolean = try {
        ffmpegAvailable() && androidx.media3.decoder.ffmpeg.FfmpegLibrary.supportsFormat(mime)
    } catch (_: Throwable) {
        false
    }

    private fun inferSubtitleMime(url: String): String {
        val lower = url.lowercase()
        return when {
            lower.contains(".vtt") || lower.contains("webvtt") -> MimeTypes.TEXT_VTT
            lower.contains(".ass") || lower.contains(".ssa") -> MimeTypes.TEXT_SSA
            lower.contains(".ttml") || lower.contains(".dfxp") -> MimeTypes.APPLICATION_TTML
            else -> MimeTypes.APPLICATION_SUBRIP
        }
    }

    private fun buildMediaItem(url: String, subUrls: List<String>): MediaItem {
        val cleanUrl = if (url.contains(".m3u8", ignoreCase = true)) {
            url.replace(Regex("&StartTimeTicks=\\d+", RegexOption.IGNORE_CASE), "")
                .replace("SegmentContainer=mp4", "SegmentContainer=ts", ignoreCase = true)
        } else {
            url
        }
        val uri = if (cleanUrl.startsWith("/")) {
            Uri.fromFile(File(cleanUrl))
        } else {
            Uri.parse(cleanUrl)
        }
        val builder = MediaItem.Builder().setUri(uri).setMediaId(cleanUrl)
        if (cleanUrl.contains(".m3u8", ignoreCase = true)) {
            builder.setMimeType(MimeTypes.APPLICATION_M3U8)
        } else if (cleanUrl.contains(".mpd", ignoreCase = true)) {
            builder.setMimeType(MimeTypes.APPLICATION_MPD)
        }

        if (subUrls.isNotEmpty()) {
            val subConfigs = subUrls.mapIndexed { idx, sUrl ->
                MediaItem.SubtitleConfiguration.Builder(Uri.parse(sUrl))
                    // Un identifiant à part (128 et plus) : libass range ses pistes par identifiant, et ceux
                    // des pistes du MKV sont de petits nombres.
                    .setId((128 + idx).toString())
                    .setMimeType(inferSubtitleMime(sUrl))
                    .setLanguage("fr")
                    // Pas « Whisper IA » : n'importe quel fichier de Jellyfin passe par là, et le menu marquait IA
                    // un .srt fait à la main (S24+, 17 nov.).
                    .setLabel(if (idx == 0) "Sous-titres externes" else "Sous-titres externes #${idx + 1}")
                    .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
                    .setRoleFlags(C.ROLE_FLAG_SUBTITLE)
                    .build()
            }
            builder.setSubtitleConfigurations(subConfigs)
        }
        return builder.build()
    }

    private fun refreshStateSnapshot() {
        val p = exoPlayer
        if (p == null || playerView?.visibility != View.VISIBLE) {
            cachedStateJson = defaultStateJson()
            return
        }

        val durMs = p.duration
        val durationSec = if (durMs != C.TIME_UNSET && durMs > 0) durMs / 1000.0 else 0.0
        val posSec = (p.currentPosition.coerceAtLeast(0L)) / 1000.0
        val eof = p.playbackState == Player.STATE_ENDED
        val paused = !p.playWhenReady || eof

        val vFormat: Format? = p.videoFormat
        val sampleMime = vFormat?.sampleMimeType.orEmpty()
        val codecs = vFormat?.codecs.orEmpty()
        val isDv = sampleMime == MimeTypes.VIDEO_DOLBY_VISION ||
            codecs.startsWith("dvhe", ignoreCase = true) ||
            codecs.startsWith("dvh1", ignoreCase = true) ||
            codecs.startsWith("dav1", ignoreCase = true)

        val dvProfile = when {
            !isDv -> ""
            codecs.contains(".05", ignoreCase = true) -> "P5"
            codecs.contains(".07", ignoreCase = true) -> "P7"
            codecs.contains(".08", ignoreCase = true) -> "P8"
            else -> "DV"
        }

        val colorTransfer = vFormat?.colorInfo?.colorTransfer ?: C.INDEX_UNSET
        val hdrType = when {
            isDv -> "Dolby Vision"
            colorTransfer == C.COLOR_TRANSFER_ST2084 || codecs.contains(".2.4.") -> "HDR10"
            colorTransfer == C.COLOR_TRANSFER_HLG -> "HLG"
            else -> "SDR"
        }

        val videoCodec = when {
            isDv -> "DOVI (HEVC)"
            sampleMime.contains("hevc", ignoreCase = true) || sampleMime.contains("h265", ignoreCase = true) -> "HEVC"
            sampleMime.contains("av01", ignoreCase = true) || sampleMime.contains("av1", ignoreCase = true) -> "AV1"
            sampleMime.contains("avc", ignoreCase = true) || sampleMime.contains("h264", ignoreCase = true) -> "H264"
            sampleMime.contains("vp9", ignoreCase = true) -> "VP9"
            sampleMime.isNotEmpty() -> sampleMime.substringAfterLast('/').uppercase()
            else -> "HEVC"
        }

        val counters = p.videoDecoderCounters
        val droppedFrames = counters?.droppedBufferCount ?: 0
        // La charge de la box (SystemLoad.kt), mesurée chaque seconde, et la réserve de vidéo déjà chargée.
        val bufferSec = ((p.bufferedPosition - p.currentPosition).coerceAtLeast(0L)) / 1000.0
        val loadNow = SystemClock.elapsedRealtime()
        if (loadNow - lastLoadAt >= 1000L) {
            lastLoadAt = loadNow
            lastLoad = SystemLoad.sample(activityRef)
            // Toutes les 10 s pendant la lecture, une ligne dans le journal de la box : de quoi retrouver la
            // cause d'une saccade après coup (images perdues, réserve, charge).
            if (!paused && loadNow - lastPerfLogAt >= 10_000L) {
                lastPerfLogAt = loadNow
                Log.i("KaonaPerf", "pos=${posSec.toInt()}s perdues=$droppedFrames reserve=${"%.1f".format(bufferSec)}s ecran=${"%.3f".format(screenHzNow())}Hz ${SystemLoad.label(lastLoad)}")
            }
        }
        val renderedCount = counters?.renderedOutputBufferCount ?: 0
        val nowMs = SystemClock.elapsedRealtime()
        if (!paused && lastFpsSampleTimeMs > 0L) {
            val elapsedMs = nowMs - lastFpsSampleTimeMs
            if (elapsedMs >= 750L) {
                val deltaFrames = (renderedCount - lastRenderedFrameCount).coerceAtLeast(0)
                if (deltaFrames > 0) {
                    measuredRenderedFps = kotlin.math.round(((deltaFrames * 1000.0) / elapsedMs) * 100.0) / 100.0
                }
                lastFpsSampleTimeMs = nowMs
                lastRenderedFrameCount = renderedCount
            }
        } else {
            lastFpsSampleTimeMs = nowMs
            lastRenderedFrameCount = renderedCount
        }

        val rawFps = vFormat?.frameRate ?: Format.NO_VALUE.toFloat()
        val streamFps = when {
            rawFps != Format.NO_VALUE.toFloat() && rawFps > 0f -> kotlin.math.round(rawFps.toDouble() * 1000.0) / 1000.0
            hintFps > 0f -> kotlin.math.round(hintFps.toDouble() * 1000.0) / 1000.0
            measuredRenderedFps > 15.0 -> snapToCinemaCadence(measuredRenderedFps).toDouble()
            else -> 23.976
        }
        if (matchFrameRateEnabled && streamFps > 0.0 && kotlin.math.abs(appliedFrameRate - streamFps.toFloat()) > 0.2f) {
            applyFrameRateMatching(streamFps.toFloat())
        }
        val renderedFps = if (measuredRenderedFps > 0.0) measuredRenderedFps else streamFps
        val videoBitrate = if (vFormat != null && vFormat.bitrate != Format.NO_VALUE && vFormat.bitrate > 0) vFormat.bitrate else 0
        val videoFormatLabel = when {
            isDv -> "dovi (12-bit)"
            hdrType != "SDR" -> "p010 (10-bit)"
            else -> "yuv420p (8-bit)"
        }
        val displayHdrObj = queryDisplayHdr(isDv, hdrType)

        // Build tracks list matching MpvTrack (sorted by container track order)
        val refs = mutableListOf<TrackRef>()
        val tracksJson = JSONArray()
        var audioSeq = 0
        var subSeq = 0

        // Dans l'ordre du conteneur, comme mpv et Jellyfin (mpvAid, mpvSid), et non dans celui des
        // décodeurs d'ExoPlayer. Ids des groupes : "N" (fichier seul) ou "enfant:N" (fichier + sous-titres
        // externes, enfant 0 = le fichier). Un id non numérique (HLS) garde l'ordre du lecteur.
        val groups = p.currentTracks.groups
        val childRe = Regex("^(\\d+):(.*)$")
        val indexedGroups = (0 until groups.size).map { idx ->
            val rawId = groups[idx].mediaTrackGroup.id
            val m = childRe.find(rawId)
            val child = m?.groupValues?.get(1)?.toIntOrNull() ?: 0
            val n = (m?.groupValues?.get(2) ?: rawId).toIntOrNull() ?: Int.MAX_VALUE
            Triple(idx, child, n)
        }.sortedWith(compareBy({ it.second }, { it.third }, { it.first }))
        for ((gIdx, gChild, _) in indexedGroups) {
            val group = groups[gIdx]
            val tType = when (group.type) {
                C.TRACK_TYPE_AUDIO -> "audio"
                C.TRACK_TYPE_TEXT -> "sub"
                else -> continue
            }
            for (tIdx in 0 until group.length) {
                val fmt = group.getTrackFormat(tIdx)
                val seqId = if (tType == "audio") ++audioSeq else ++subSeq
                val lang = fmt.language.orEmpty().ifEmpty { "und" }
                val label = fmt.label.orEmpty().ifEmpty {
                    if (tType == "audio") "Piste Audio #$seqId ($lang)" else "Sous-titres #$seqId ($lang)"
                }
                // Les sous-titres lus par media3 arrivent en « application/x-media3-cues » : leur vrai format est dans
                // codecs (text/x-ssa…). Sans ça, le menu affichait « X-MEDIA3-CUES » au lieu de « Stylés » (13 nov.).
                val trackMime = (if (fmt.sampleMimeType == "application/x-media3-cues") fmt.codecs else fmt.sampleMimeType).orEmpty()
                val codecName = when (trackMime) {
                    MimeTypes.TEXT_SSA -> "ASS"
                    MimeTypes.APPLICATION_SUBRIP -> "SRT"
                    MimeTypes.TEXT_VTT -> "VTT"
                    else -> trackMime.substringAfterLast('/').uppercase()
                }.ifEmpty {
                    if (tType == "audio") "EAC3" else "SRT"
                }
                val ch = if (fmt.channelCount != Format.NO_VALUE) fmt.channelCount else 0
                val isDef = (fmt.selectionFlags and C.SELECTION_FLAG_DEFAULT) != 0
                val isSel = group.isTrackSelected(tIdx)

                refs.add(
                    TrackRef(
                        id = seqId,
                        trackType = tType,
                        child = gChild,
                        groupIndex = gIdx,
                        trackIndex = tIdx,
                        lang = lang,
                        title = label,
                        codec = codecName,
                        channels = ch,
                        isDefault = isDef,
                        isSelected = isSel,
                    )
                )

                tracksJson.put(
                    JSONObject()
                        .put("id", seqId)
                        .put("trackType", tType)
                        .put("lang", lang)
                        .put("title", label)
                        .put("codec", codecName)
                        .put("channels", ch)
                        .put("default", isDef)
                        .put("selected", isSel)
                        // Un fichier de sous-titres ajouté (enfant 1 et plus) : son adresse, pour que la page le
                        // reconnaisse et ne le montre qu'une fois dans son menu.
                        .apply { if (tType == "sub" && gChild > 0) externalSubUrls.getOrNull(gChild - 1)?.let { put("externalUrl", it) } }
                )
            }
        }
        currentTrackRefs = refs

        val stateObj = JSONObject()
            .put("active", true)
            .put("paused", paused)
            .put("eof", eof)
            .put("timePos", posSec)
            .put("duration", durationSec)
            .put("volume", (playerVolume * 100.0).toInt())
            .put("muted", isMuted)
            .put("speed", p.playbackParameters.speed.toDouble())
            // Sans clé ni jeton : cet état se lit depuis tout cadre de la page (addJavascriptInterface).
            .put("filename", redactUrl(currentUrl).substringAfterLast('/'))
            .put("videoCodec", videoCodec)
            .put("videoFormat", videoFormatLabel)
            .put("width", p.videoSize.width)
            .put("height", p.videoSize.height)
            .put("fps", streamFps)
            .put("renderedFps", renderedFps)
            .put("droppedFrames", droppedFrames)
            .put("bufferSec", bufferSec)
            .put("load", lastLoad)
            .put("videoBitrate", videoBitrate)
            .put("hdrType", hdrType)
            .put("dolbyVision", isDv)
            .put("dvProfile", dvProfile)
            .put("colormatrix", if (isDv || hdrType != "SDR") "bt.2020-ncl" else "bt.709")
            .put("primaries", if (isDv || hdrType != "SDR") "bt.2020" else "bt.709")
            .put("gamma", if (isDv || hdrType == "HDR10") "pq" else if (hdrType == "HLG") "hlg" else "bt.1886")
            .put("sigPeak", if (isDv || hdrType == "HDR10") 4.0 else 1.0)
            .put("hwdec", "MediaCodec")
            .put("vo", "SurfaceView HDR")
            .put("displayHdr", displayHdrObj)
            .put("tracks", tracksJson)

        cachedStateJson = stateObj.toString()
    }

    private fun selectTrackByTypeAndId(trackType: String, targetIdStr: String) {
        val p = exoPlayer ?: return
        val tTypeConst = if (trackType == "audio") C.TRACK_TYPE_AUDIO else C.TRACK_TYPE_TEXT

        if (trackType == "sub" && (targetIdStr == "no" || targetIdStr == "false" || targetIdStr == "0")) {
            p.trackSelectionParameters = p.trackSelectionParameters
                .buildUpon()
                .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                .build()
            refreshStateSnapshot()
            return
        }

        val targetId = targetIdStr.toIntOrNull()
        if (targetId == null) {
            if (trackType == "sub" && targetIdStr == "auto") {
                p.trackSelectionParameters = p.trackSelectionParameters
                    .buildUpon()
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                    .build()
                refreshStateSnapshot()
            }
            return
        }

        val ref = currentTrackRefs.find { it.trackType == trackType && it.id == targetId } ?: return
        val groups = p.currentTracks.groups
        if (ref.groupIndex >= groups.size) return
        val group = groups[ref.groupIndex]

        if (trackType == "audio" && ref.trackIndex < group.length && !group.isTrackSupported(ref.trackIndex)) {
            val f = group.getTrackFormat(ref.trackIndex)
            Log.w("KaonaVideo", "Piste son choisie sans décodeur : ${f.sampleMimeType} ${f.codecs ?: ""} (${androidx.media3.common.util.Util.getFormatSupportString(group.getTrackSupport(ref.trackIndex))})")
            if (currentUrl.contains("static=true") && fallbackTriggeredForUrl != currentUrl) {
                fallbackTriggeredForUrl = currentUrl
                notifyJsFallback("audio_codec_unsupported", targetId.toString())
                return
            }
            if (isLocalUrl(currentUrl)) notifyJsMessage("Son de cette piste illisible sur cet appareil")
        }

        p.trackSelectionParameters = p.trackSelectionParameters
            .buildUpon()
            .setTrackTypeDisabled(tTypeConst, false)
            .clearOverridesOfType(tTypeConst)
            .addOverride(TrackSelectionOverride(group.mediaTrackGroup, ref.trackIndex))
            .build()
        refreshStateSnapshot()
    }

    private fun cycleTrack(trackType: String) {
        val list = currentTrackRefs.filter { it.trackType == trackType }
        if (list.isEmpty()) return
        val currentIdx = list.indexOfFirst { it.isSelected }
        if (trackType == "sub") {
            if (currentIdx == list.size - 1) {
                selectTrackByTypeAndId("sub", "no")
                return
            }
        }
        val next = list[(currentIdx + 1) % list.size]
        selectTrackByTypeAndId(trackType, next.id.toString())
    }

    private fun defaultStateJson(): String {
        return JSONObject()
            .put("active", false)
            .put("paused", true)
            .put("eof", false)
            .put("timePos", 0.0)
            .put("duration", 0.0)
            .put("volume", 100)
            .put("muted", false)
            .put("speed", 1.0)
            .put("filename", "")
            .put("videoCodec", "")
            .put("videoFormat", "")
            .put("width", 0)
            .put("height", 0)
            .put("fps", 0.0)
            .put("renderedFps", 0.0)
            .put("droppedFrames", 0)
            .put("videoBitrate", 0)
            .put("hdrType", "SDR")
            .put("dolbyVision", false)
            .put("dvProfile", "")
            .put("colormatrix", "")
            .put("primaries", "")
            .put("gamma", "")
            .put("sigPeak", 0.0)
            .put("hwdec", "MediaCodec")
            .put("vo", "SurfaceView HDR")
            .put("displayHdr", queryDisplayHdr(false, "SDR"))
            .put("tracks", JSONArray())
            .toString()
    }

    // Les listes de l'Accueil Kaona et de l'écran de veille : écrites hors du fil principal, l'une après
    // l'autre, dans l'ordre où elles sont données (la page, HomeResume.kt).
    private val boxFiles = java.util.concurrent.Executors.newSingleThreadExecutor()

    /** Une tâche sur les fichiers de ces listes, après celles déjà en attente. */
    internal fun onBoxFiles(task: () -> Unit) {
        boxFiles.execute {
            try {
                task()
            } catch (_: Exception) {}
        }
    }

    private fun writeBoxFile(name: String, json: String) {
        val dir = activityRef?.filesDir ?: return
        onBoxFiles { java.io.File(dir, name).writeText(json) }
    }

    /** Après les listes déjà en attente : aucune ne revient une fois la box vidée (KaonaRemoteService.forget). */
    internal fun dropBoxFiles(dir: java.io.File) {
        onBoxFiles {
            for (name in listOf(KaonaHome.HOME_FILE, KaonaDream.SCREENSAVER_FILE)) java.io.File(dir, name).delete()
        }
    }

    class KaonaVideoBridge {
        @JavascriptInterface
        fun isTv(): Boolean {
            return isTvMode
        }

        // Le mode nuit (NightMode.kt) : allumé, la box décode le son et l'adoucit. Si le son doit changer de chemin
        // pendant un film (envoyé tel quel à l'ampli, ou l'inverse), le lecteur se recharge à la même seconde.
        @JavascriptInterface
        fun setNightMode(on: Boolean) {
            if (NightMode.set(on)) mainHandler.post { reloadForAudioPath() }
        }

        // « Envoyer le son tel quel » et la barre de son par l'ARC (SoundPassthrough.kt) : le Dolby Digital (Plus)
        // part tel quel même si l'écran ne l'annonce pas ; le lecteur se recharge à la même seconde si besoin.
        @JavascriptInterface
        fun setSoundPassthrough(on: Boolean) {
            if (SoundPassthrough.set(on)) mainHandler.post { reloadForAudioPath() }
        }

        // Le bouton cast du lecteur (téléphone) : pourquoi le cast direct manque (vide s'il est là), et la
        // recopie d'écran d'Android en secours (KaonaCast.kt).
        @JavascriptInterface
        fun castUnavailable(): String = KaonaCast.unavailable

        @JavascriptInterface
        fun openScreenMirroring(): Boolean {
            var ok = false
            val latch = java.util.concurrent.CountDownLatch(1)
            mainHandler.post {
                ok = KaonaCast.openScreenMirroring(activityRef)
                latch.countDown()
            }
            latch.await(2, java.util.concurrent.TimeUnit.SECONDS)
            return ok
        }

        // La box confie sa connexion Jellyfin au service natif (toujours prêt, même appli fermée).
        // Par AppOrders, pas par window.KaonaAndroidVideo.
        fun setRemoteConfig(json: String) {
            val ctx = activityRef ?: return
            KaonaRemoteService.saveConfig(ctx.applicationContext, json)
            KaonaRemoteService.start(ctx.applicationContext)
        }

        // Plus de serveur, ou compte déconnecté : le service s'arrête et rend ce qu'il gardait.
        // Par AppOrders, pas par window.KaonaAndroidVideo.
        fun forgetRemote() {
            val ctx = activityRef ?: return
            KaonaRemoteService.forget(ctx.applicationContext)
        }

        @JavascriptInterface
        fun takePendingRemote(): String {
            val m = pendingRemote
            pendingRemote = ""
            // Un film demandé il y a plus d'une minute (Kaona n'a pas pu s'ouvrir) : oublié, il ne doit
            // pas démarrer par surprise à la prochaine ouverture.
            return if (android.os.SystemClock.elapsedRealtime() - pendingRemoteAt > 60_000) "" else m
        }

        @JavascriptInterface
        fun isRemoteConnected(): Boolean = KaonaRemoteService.isConnected()

        @JavascriptInterface
        fun takePendingRoute(): String {
            val r = pendingRoute
            pendingRoute = ""
            return r
        }

        // La liste de l'écran de veille (KaonaDream.kt), écrite dans les fichiers de l'appli.
        // Par AppOrders, pas par window.KaonaAndroidVideo.
        fun setScreensaverItems(json: String) {
            writeBoxFile(KaonaDream.SCREENSAVER_FILE, json)
        }

        @JavascriptInterface
        fun isHomeLauncher(): Boolean {
            val ctx = activityRef ?: return false
            return try { KaonaHome.isHome(ctx) } catch (_: Exception) { false }
        }

        // L'Accueil Kaona (KaonaHome.kt) : « Reprendre » et « À suivre », relus à chaque retour à l'accueil.
        // Par AppOrders, pas par window.KaonaAndroidVideo.
        fun setHomeItems(json: String) {
            writeBoxFile(KaonaHome.HOME_FILE, json)
        }

        @JavascriptInterface
        fun setFieldFocus(kind: String) {
            fieldFocus = if (kind == "text" || kind == "select") kind else ""
        }

        // Un toucher d'écran simulé en (x, y), en pixels CSS de la page : Android n'ouvre le clavier
        // d'un champ (et la liste d'un <select>) que sur un vrai toucher, pas sur un focus posé par la page.
        // Par AppOrders, pas par window.KaonaAndroidVideo.
        fun tapAt(x: Float, y: Float) {
            mainHandler.post {
                val web = webViewRef ?: return@post
                val d = web.resources.displayMetrics.density
                val px = x * d
                val py = y * d
                val t = SystemClock.uptimeMillis()
                // Un doigt sur l'écran tactile (comme « adb shell input tap ») : Chrome n'ouvre le clavier
                // que pour un toucher de doigt, pas pour un pointeur de type inconnu.
                fun touch(action: Int, at: Long): MotionEvent {
                    val props = MotionEvent.PointerProperties().apply {
                        id = 0
                        toolType = MotionEvent.TOOL_TYPE_FINGER
                    }
                    val coords = MotionEvent.PointerCoords().apply {
                        this.x = px
                        this.y = py
                        pressure = 1f
                        size = 1f
                    }
                    return MotionEvent.obtain(
                        t, at, action, 1, arrayOf(props), arrayOf(coords),
                        0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0
                    )
                }
                val down = touch(MotionEvent.ACTION_DOWN, t)
                web.dispatchTouchEvent(down)
                down.recycle()
                mainHandler.postDelayed({
                    val up = touch(MotionEvent.ACTION_UP, t + 60)
                    web.dispatchTouchEvent(up)
                    up.recycle()
                }, 60)
            }
        }

        @JavascriptInterface
        fun getCapabilitiesJson(): String {
            var hasDolbyVision = false
            var hasAc3 = false
            var hasHevcMain10 = false
            var hasEac3 = false
            try {
                val list = android.media.MediaCodecList(android.media.MediaCodecList.ALL_CODECS)
                for (info in list.codecInfos) {
                    if (info.isEncoder) continue
                    for (type in info.supportedTypes) {
                        if (type.equals(MimeTypes.VIDEO_DOLBY_VISION, ignoreCase = true)) {
                            hasDolbyVision = true
                        } else if (type.equals(MimeTypes.VIDEO_H265, ignoreCase = true)) {
                            val caps = try { info.getCapabilitiesForType(type) } catch (_: Exception) { null }
                            val profiles = caps?.profileLevels ?: emptyArray()
                            if (profiles.any { it.profile == 2 || it.profile == 4096 || it.profile == 8192 }) {
                                hasHevcMain10 = true
                            }
                        } else if (
                            type.equals(MimeTypes.AUDIO_E_AC3, ignoreCase = true) ||
                            type.equals(MimeTypes.AUDIO_E_AC3_JOC, ignoreCase = true)
                        ) {
                            hasEac3 = true
                        } else if (type.equals(MimeTypes.AUDIO_AC3, ignoreCase = true)) {
                            hasAc3 = true
                        }
                    }
                }
            } catch (_: Exception) {}
            return JSONObject()
                .put("dolbyVision", hasDolbyVision)
                .put("hevcMain10", hasHevcMain10)
                // L'E-AC3 : par le décodeur de l'appareil, sinon par l'extension FFmpeg (son seulement).
                .put("eac3", hasEac3 || ffmpegDecodes(MimeTypes.AUDIO_E_AC3))
                .put("eac3Hardware", hasEac3)
                .put("ac3Hardware", hasAc3)
                .put("ffmpegExt", ffmpegAvailable())
                .put("ffmpegDts", ffmpegDecodes(MimeTypes.AUDIO_DTS))
                .put("ffmpegTrueHd", ffmpegDecodes(MimeTypes.AUDIO_TRUEHD))
                .toString()
        }

        // Mise à jour dans l'appli : télécharge l'APK publiée sur kaona-api (dans le cache, dossier
        // « updates »), vérifie son empreinte SHA-256, puis ouvre l'installeur d'Android. La même clé
        // signe toutes les APK : Android met l'appli à jour en gardant ses données (comptes, sources).
        // Suivi : window.__kaonaUpdateProgress(pourcent), puis window.__kaonaUpdateDone(erreur ou "").
        // Par AppOrders, pas par window.KaonaAndroidVideo.
        fun downloadAndInstallUpdate(url: String, sha256: String) {
            val act = activityRef ?: return
            fun report(js: String) {
                webViewRef?.let { web -> web.post { try { web.evaluateJavascript(js, null) } catch (_: Exception) {} } }
            }
            fun done(error: String) = report("window.__kaonaUpdateDone && window.__kaonaUpdateDone(${JSONObject.quote(error)})")
            // Seul le serveur de mises à jour de Kaona est accepté.
            if (UPDATE_PREFIX.isEmpty() || !url.startsWith(UPDATE_PREFIX)) return done("adresse de mise à jour refusée")
            Thread {
                try {
                    val dir = File(act.cacheDir, "updates").apply { mkdirs() }
                    dir.listFiles()?.forEach { it.delete() }
                    val apk = File(dir, "kaona-video.apk")
                    // Écrit d'abord dans un fichier « .part » : un téléchargement coupé ne laisse jamais un
                    // APK incomplet qui ressemble à un vrai.
                    val part = File(dir, "kaona-video.apk.part")
                    val conn = java.net.URL(url).openConnection() as java.net.HttpURLConnection
                    // Le fichier vient de l'adresse vérifiée ci-dessus, pas d'une autre vers laquelle elle renverrait.
                    conn.instanceFollowRedirects = false
                    conn.connectTimeout = 15000
                    conn.readTimeout = 30000
                    conn.setRequestProperty("User-Agent", "KaonaVideoPlayer/${BuildConfig.VERSION_NAME} (Android)")
                    if (conn.responseCode != 200) throw Exception("serveur HTTP ${conn.responseCode}")
                    val total = conn.contentLengthLong
                    val digest = java.security.MessageDigest.getInstance("SHA-256")
                    var got = 0L
                    var lastPct = -1
                    conn.inputStream.use { input ->
                        part.outputStream().use { output ->
                            val buf = ByteArray(64 * 1024)
                            while (true) {
                                val n = input.read(buf)
                                if (n < 0) break
                                output.write(buf, 0, n)
                                digest.update(buf, 0, n)
                                got += n
                                if (total > 0) {
                                    val pct = ((got * 100) / total).toInt()
                                    if (pct != lastPct && pct % 5 == 0) {
                                        lastPct = pct
                                        report("window.__kaonaUpdateProgress && window.__kaonaUpdateProgress($pct)")
                                    }
                                }
                            }
                        }
                    }
                    val hex = digest.digest().joinToString("") { "%02x".format(it) }
                    val want = sha256.removePrefix("sha256:").lowercase()
                    if (want.isEmpty() || hex != want) {
                        part.delete()
                        throw Exception("fichier abîmé (empreinte différente), rien n'est installé")
                    }
                    if (!part.renameTo(apk)) throw Exception("enregistrement impossible")
                    // L'APK lui-même : la même appli, plus récente, et signée par la même clé que celle
                    // installée ; des certificats illisibles sont un refus (ApkRules).
                    ApkCheck.refusal(act, apk)?.let { reason ->
                        apk.delete()
                        throw Exception(reason)
                    }
                    mainHandler.post {
                        try {
                            // La première fois : Android demande d'autoriser Kaona à installer des applis.
                            // L'APK attend : au retour dans l'appli, l'installation reprend seule (onResume).
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !act.packageManager.canRequestPackageInstalls()) {
                                pendingInstallApk = apk
                                // Retenu aussi sur le disque : si Android relance l'appli pendant que l'on
                                // donne l'autorisation, l'installation reprend quand même au retour.
                                act.getSharedPreferences("kaona_update", android.content.Context.MODE_PRIVATE).edit().putString("pending", apk.path).apply()
                                act.startActivity(
                                    android.content.Intent(
                                        android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                        Uri.parse("package:" + act.packageName)
                                    )
                                )
                                done("permission")
                                return@post
                            }
                            launchInstaller(act, apk)
                            done("")
                        } catch (t: Throwable) {
                            done(t.message ?: "installeur introuvable")
                        }
                    }
                } catch (t: Throwable) {
                    done(t.message ?: "téléchargement impossible")
                }
            }.start()
        }

        // L'installation de l'utilisateur, détectée : ce que la chaîne HDMI accepte comme son (télé, ou
        // ampli et barre de son en ARC/eARC), les HDR de l'écran, les fréquences possibles. Affiché dans
        // Réglages et utilisé pour régler seul ce qui en dépend (Auto-Hz).
        @JavascriptInterface
        fun getSetupJson(): String {
            val out = JSONObject()
            try {
                val act = activityRef
                out.put("sdk", Build.VERSION.SDK_INT).put("tv", isTvMode).put("model", "${Build.MANUFACTURER} ${Build.MODEL}")
                val am = act?.getSystemService(android.content.Context.AUDIO_SERVICE) as? android.media.AudioManager
                val outs = am?.getDevices(android.media.AudioManager.GET_DEVICES_OUTPUTS) ?: emptyArray()
                val hdmiTypes = mutableSetOf(android.media.AudioDeviceInfo.TYPE_HDMI, android.media.AudioDeviceInfo.TYPE_HDMI_ARC)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) hdmiTypes.add(android.media.AudioDeviceInfo.TYPE_HDMI_EARC)
                val hdmi = outs.filter { it.type in hdmiTypes }
                val arc = hdmi.any { it.type != android.media.AudioDeviceInfo.TYPE_HDMI }
                val names = linkedSetOf<String>()
                var pcmChannels = 0
                for (d in hdmi) {
                    for (e in d.encodings) {
                        when (e) {
                            android.media.AudioFormat.ENCODING_AC3 -> names.add("Dolby Digital")
                            android.media.AudioFormat.ENCODING_E_AC3 -> names.add("Dolby Digital Plus")
                            android.media.AudioFormat.ENCODING_DTS -> names.add("DTS")
                            android.media.AudioFormat.ENCODING_DTS_HD -> names.add("DTS-HD")
                            android.media.AudioFormat.ENCODING_DOLBY_TRUEHD -> names.add("Dolby TrueHD")
                            else -> {
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && e == android.media.AudioFormat.ENCODING_E_AC3_JOC) names.add("Dolby Atmos (DD+)")
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && e == android.media.AudioFormat.ENCODING_DOLBY_MAT) names.add("Dolby Atmos (TrueHD)")
                            }
                        }
                    }
                    for (c in d.channelCounts) if (c > pcmChannels) pcmChannels = c
                }
                // Ce que le système annonce pour la sortie (y compris les formats « dynamiques » lus dans l'EDID).
                try {
                    val caps = androidx.media3.exoplayer.audio.AudioCapabilities.getCapabilities(
                        act!!.applicationContext,
                        androidx.media3.common.AudioAttributes.DEFAULT,
                        null
                    )
                    if (caps.supportsEncoding(C.ENCODING_AC3)) names.add("Dolby Digital")
                    if (caps.supportsEncoding(C.ENCODING_E_AC3)) names.add("Dolby Digital Plus")
                    if (caps.supportsEncoding(C.ENCODING_E_AC3_JOC)) names.add("Dolby Atmos (DD+)")
                    if (caps.supportsEncoding(C.ENCODING_DTS)) names.add("DTS")
                    if (caps.supportsEncoding(C.ENCODING_DTS_HD)) names.add("DTS-HD")
                    if (caps.supportsEncoding(C.ENCODING_DOLBY_TRUEHD)) names.add("Dolby TrueHD")
                    out.put("maxChannels", caps.maxChannelCount)
                } catch (_: Throwable) {}
                out.put("hdmi", hdmi.isNotEmpty())
                out.put("arc", arc)
                out.put("audioFormats", JSONArray(names.toList()))
                out.put("pcmChannels", pcmChannels)

                @Suppress("DEPRECATION")
                val disp = act?.windowManager?.defaultDisplay
                val modes = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) disp?.supportedModes ?: emptyArray() else emptyArray()
                val cur = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) disp?.mode else null
                val rates = modes.filter { cur == null || (it.physicalWidth == cur.physicalWidth && it.physicalHeight == cur.physicalHeight) }
                    .map { kotlin.math.round(it.refreshRate * 100f) / 100f }.distinct().sorted()
                out.put("refreshRates", JSONArray(rates.map { it.toDouble() }))
                out.put("uiSize", if (cur != null) "${cur.physicalWidth}×${cur.physicalHeight}" else "")
                // Changer de fréquence : plusieurs fréquences proposées, ou Android 12+ (réglage « Faire
                // correspondre la fréquence d'images » du système, que Surface.setFrameRate déclenche).
                out.put("frameRateSwitch", rates.size > 1 || Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
                val hdr = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    @Suppress("DEPRECATION")
                    disp?.hdrCapabilities?.supportedHdrTypes ?: IntArray(0)
                } else IntArray(0)
                out.put("hdrTypes", JSONArray(hdr.toList().mapNotNull {
                    when (it) { 1 -> "Dolby Vision"; 2 -> "HDR10"; 3 -> "HLG"; 4 -> "HDR10+"; else -> null }
                }))
            } catch (t: Throwable) {
                out.put("error", t.message ?: "détection impossible")
            }
            return out.toString()
        }

        @JavascriptInterface
        fun getStatusJson(): String {
            return JSONObject()
                .put("available", true)
                .put("version", "Media3 ExoPlayer ${androidx.media3.common.MediaLibraryInfo.VERSION} (MediaCodec)")
                .put("path", "android.media.MediaCodec (SurfaceView HDR)")
                .put("renderer", "MediaCodec HEVC Dolby Vision & HDR10 · SurfaceView")
                .put("displayHdr", queryDisplayHdr(false, "SDR"))
                .put("error", JSONObject.NULL)
                .toString()
        }

        @JavascriptInterface
        fun getStateJson(): String {
            return cachedStateJson
        }

        @JavascriptInterface
        fun play(optionsJson: String) {
            val opts = try { JSONObject(optionsJson) } catch (_: Exception) { JSONObject() }
            val url = opts.optString("url", "")
            if (url.isEmpty()) return
            tvAppliedFps = 0f // un nouveau film : sa fréquence sera choisie une fois
            val startSec = opts.optDouble("startSec", 0.0)
            val aid = opts.optString("aid", "auto")
            val sid = opts.optString("sid", "no")
            matchFrameRateEnabled = opts.optBoolean("matchFrameRate", true)
            val optFps = opts.optDouble("fps", 0.0).toFloat()
            hintFps = if (optFps > 0f && !optFps.isNaN()) optFps else 0f
            val extArr = opts.optJSONArray("externalSubs")
            val subs = mutableListOf<String>()
            if (extArr != null) {
                for (i in 0 until extArr.length()) {
                    val s = extArr.optString(i, "")
                    if (s.isNotEmpty()) subs.add(s)
                }
            }

            mainHandler.post {
                val act = activityRef ?: return@post
                val p = ensurePlayer(act)
                ensurePlayerViewAttached(act)
                currentUrl = url
                fallbackTriggeredForUrl = ""
                externalSubUrls = subs
                pendingAid = if (aid != "auto" && aid.isNotEmpty()) aid else ""
                pendingSid = if (sid != "no" && sid != "auto" && sid.isNotEmpty()) sid else ""
                // Un sous-titre externe choisi au lancement arrive avec sid "auto" : on le force, sinon un
                // sous-titre intégré « par défaut » ou « forcé » passerait devant.
                pendingSubUrl = if ((sid == "auto" || sid.isEmpty()) && subs.isNotEmpty()) subs[0] else ""
                appliedTargetOutputMode = ""
                appliedFrameRate = 0f
                lastFpsSampleTimeMs = 0L
                lastRenderedFrameCount = 0
                measuredRenderedFps = 0.0

                act.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                playerView?.visibility = View.VISIBLE
                hzSwitchPending = false
                networkRetries = 0
                // Un refus de la sortie son d'un film précédent ne vaut pas pour celui-ci (SoundPassthrough.kt).
                SoundPassthrough.takeJustRefused()
                if (matchFrameRateEnabled && hintFps > 0f) {
                    applyFrameRateMatching(hintFps)
                }
                // Un changement de fréquence et un Dolby Vision qui démarre en même temps : la LG C3
                // perdait l'image (écran noir). Le film attend que la télé se recale.
                val settleMs = if (hzSwitchPending && isTvMode) 1_800L else 0L
                hzSwitchPending = false

                val disableSubsInitially = (sid == "no" && subs.isEmpty())
                p.trackSelectionParameters = p.trackSelectionParameters
                    .buildUpon()
                    .clearOverridesOfType(C.TRACK_TYPE_AUDIO)
                    .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, disableSubsInitially)
                    .build()

                val mediaItem = buildMediaItem(url, subs)
                val startPlayback = {
                    p.setMediaItem(mediaItem, (startSec * 1000.0).toLong().coerceAtLeast(0L))
                    p.prepare()
                    p.playWhenReady = true
                }
                if (settleMs > 0) mainHandler.postDelayed({ if (exoPlayer === p) startPlayback() }, settleMs) else startPlayback()

                mainHandler.removeCallbacks(pollRunnable)
                mainHandler.post(pollRunnable)
            }
        }

        // « Écouter sur… » (AudioShare.kt) : le son part sur un autre appareil du réseau local.
        // Rend « ip:port/sync/<jeton> » du flux de position, ou « » si le réseau local est introuvable.
        @JavascriptInterface
        fun startAudioShare(delayMs: Int): String {
            AudioShare.setDelay(delayMs)
            return AudioShare.start { exoPlayer }
        }

        @JavascriptInterface
        fun setAudioShareDelay(delayMs: Int) {
            AudioShare.setDelay(delayMs)
        }

        @JavascriptInterface
        fun stopAudioShare() {
            AudioShare.stop(if (isMuted) 0f else playerVolume)
        }

        @JavascriptInterface
        fun isAudioShared(): Boolean = AudioShare.active

        // Un appareil suit la lecture et joue le son.
        @JavascriptInterface
        fun isAudioShareFollowed(): Boolean = AudioShare.followed

        @JavascriptInterface
        fun getAudioShareOutputs(): String = AudioShare.peerOutputs

        // La tuile « Mon ordinateur » (PcInputActivity) : seulement pour l’administrateur (rôle du compte, donné par la page).
        // Par AppOrders, pas par window.KaonaAndroidVideo.
        fun setPcTile(on: Boolean) {
            val ctx = activityRef ?: return
            // L'Accueil Kaona prend une taille plus petite par défaut chez l'administrateur (près de l'écran).
            ctx.getSharedPreferences("kaona_home", android.content.Context.MODE_PRIVATE).edit().putBoolean("admin", on).apply()
            try {
                val cn = android.content.ComponentName(ctx, PcInputActivity::class.java)
                val want = if (on) android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_ENABLED else android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DISABLED
                if (ctx.packageManager.getComponentEnabledSetting(cn) != want) {
                    ctx.packageManager.setComponentEnabledSetting(cn, want, android.content.pm.PackageManager.DONT_KILL_APP)
                }
            } catch (_: Exception) {}
        }

        // L'Accueil Kaona à la place de celui de Google, sans ordinateur (KaonaAccessibilityService) :
        // { replace, accessibility } ; le choix, et le réglage d'accessibilité à ouvrir.
        @JavascriptInterface
        fun homeReplaceState(): String {
            val ctx = activityRef ?: return "{}"
            return org.json.JSONObject()
                .put("replace", KaonaAccessibilityService.replaceGoogleHome(ctx))
                .put("accessibility", KaonaAccessibilityService.isEnabled(ctx))
                .toString()
        }

        // Par AppOrders, pas par window.KaonaAndroidVideo.
        fun setHomeReplace(on: Boolean) {
            val ctx = activityRef ?: return
            // Seulement le choix : l'alias « accueil » (KaonaHomeLauncher) reste tel quel, sinon Android
            // pourrait demander quel accueil utiliser.
            KaonaAccessibilityService.setReplaceGoogleHome(ctx, on)
        }

        // Par AppOrders, pas par window.KaonaAndroidVideo.
        fun openAccessibilitySettings() {
            val ctx = activityRef ?: return
            try {
                ctx.startActivity(android.content.Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: Exception) {}
        }

        // Par AppOrders, pas par window.KaonaAndroidVideo.
        fun openKaonaHome() {
            val ctx = activityRef ?: return
            try {
                ctx.startActivity(android.content.Intent(ctx, KaonaHome::class.java).putExtra(KaonaHome.EXTRA_SHOW_HOME, true).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: Exception) {}
        }

        // Ce que le bouton Accueil ouvre quand l'Accueil Kaona est l'accueil : « kaona » ou « video »
        // (Kaona Video directement).
        @JavascriptInterface
        fun getHomeMode(): String {
            val ctx = activityRef ?: return "kaona"
            return if (ctx.getSharedPreferences("kaona_home", android.content.Context.MODE_PRIVATE).getBoolean("open_video", false)) "video" else "kaona"
        }

        // Par AppOrders, pas par window.KaonaAndroidVideo.
        fun setHomeMode(mode: String) {
            if (mode != "kaona" && mode != "video") return
            val ctx = activityRef ?: return
            ctx.getSharedPreferences("kaona_home", android.content.Context.MODE_PRIVATE).edit().putBoolean("open_video", mode == "video").apply()
        }

        // L'accueil qu'Android ouvre au bouton Accueil : « kaona », « google » (revenu après une mise à
        // jour) ou « autre ».
        @JavascriptInterface
        fun homeApp(): String {
            val ctx = activityRef ?: return ""
            return try {
                val r = ctx.packageManager.resolveActivity(
                    android.content.Intent(android.content.Intent.ACTION_MAIN).addCategory(android.content.Intent.CATEGORY_HOME),
                    android.content.pm.PackageManager.MATCH_DEFAULT_ONLY
                )
                val pkg = r?.activityInfo?.packageName.orEmpty()
                when {
                    pkg == ctx.packageName -> "kaona"
                    pkg.startsWith("com.google.android") -> "google"
                    else -> "autre:$pkg"
                }
            } catch (_: Exception) {
                ""
            }
        }

        // La charge de la box (Réglages, « Diagnostic de la box ») : JSON de SystemLoad.
        @JavascriptInterface
        fun getSystemLoad(): String = SystemLoad.sample(activityRef).toString()

        // Le boîtier (Réglages, « Ton boîtier ») : modèle, puce, version, chaleur, réseau, stockage.
        @JavascriptInterface
        fun getBoxInfo(): String = BoxInfo.read(activityRef).toString()

        // Le grain anti-paliers et le voile sur le film (Réglages, Image HDR) : 0 à 100, 0 à 60.
        @JavascriptInterface
        fun getPictureOverlay(): String {
            val ctx = activityRef ?: return "{}"
            val p = PictureOverlay.prefs(ctx)
            return org.json.JSONObject().put("grain", p.getInt("grain", 0)).put("dim", p.getInt("dim", 0)).toString()
        }

        // Par AppOrders, pas par window.KaonaAndroidVideo.
        fun setPictureOverlay(grain: Int, dim: Int) {
            val ctx = activityRef ?: return
            PictureOverlay.prefs(ctx).edit().putInt("grain", grain.coerceIn(0, 100)).putInt("dim", dim.coerceIn(0, 60)).apply()
            mainHandler.post { pictureOverlay?.set(grain, dim) }
        }

        // La fréquence de l'interface (Réglages, Apparence) : ce que l'appareil permet, et le choix.
        @JavascriptInterface
        fun getUiRefresh(): String = UiRefresh.describe(activityRef).toString()

        // Par AppOrders, pas par window.KaonaAndroidVideo.
        fun setUiRefresh(mode: String) {
            val act = activityRef ?: return
            UiRefresh.setMode(act, mode)
            mainHandler.post { applyUiRefreshIfIdle(act) }
        }

        // La télé branchée (Réglages, « Ta télé ») : ce qu'elle dit d'elle par le HDMI, plus le modèle
        // exact d'une LG reliée, lu une fois en arrière-plan.
        // L'image de la télé réglée par Kaona pendant un film (le TruMotion d'une LG reliée, LgTv.setPicture).
        // La réponse revient par window.__kaonaTvPicture(ok, message, réglages).
        // Par AppOrders, pas par window.KaonaAndroidVideo.
        fun setTvPicture(json: String) {
            val ctx = activityRef ?: return
            val settings = try { JSONObject(json) } catch (_: Exception) { return }
            LgTv.setPicture(ctx, settings) { ok, msg ->
                val js = "window.__kaonaTvPicture && window.__kaonaTvPicture($ok, ${JSONObject.quote(msg)}, ${JSONObject.quote(json)})"
                webViewRef?.let { web -> web.post { try { web.evaluateJavascript(js, null) } catch (_: Exception) {} } }
            }
        }

        @JavascriptInterface
        fun getTvInfo(): String {
            val ctx = activityRef ?: return "{}"
            LgTv.fetchModel(ctx)
            return TvInfo.read(ctx).toString()
        }

        @JavascriptInterface
        fun stop() {
            AudioShare.stop(if (isMuted) 0f else playerVolume)
            mainHandler.post {
                mainHandler.removeCallbacks(pollRunnable)
                exoPlayer?.let {
                    it.playWhenReady = false
                    it.stop()
                    it.clearMediaItems()
                }
                playerView?.visibility = View.GONE
                currentUrl = ""
                pendingAid = ""
                pendingSid = ""
                pendingSubUrl = ""
                externalSubUrls.clear()
                restoreDisplayFrameRate()
                cachedStateJson = defaultStateJson()

                activityRef?.let { act ->
                    act.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    val lp = act.window.attributes
                    lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                    act.window.attributes = lp
                }
            }
        }

        @JavascriptInterface
        fun command(argsJson: String) {
            val arr = try { JSONArray(argsJson) } catch (_: Exception) { return }
            if (arr.length() == 0) return
            val cmd = arr.optString(0, "")
            val arg1 = arr.optString(1, "")

            mainHandler.post {
                val p = exoPlayer ?: return@post
                when (cmd) {
                    "cycle" -> when (arg1) {
                        "pause" -> {
                            p.playWhenReady = !p.playWhenReady
                            refreshStateSnapshot()
                        }
                        "mute" -> {
                            isMuted = !isMuted
                            p.volume = if (isMuted || AudioShare.active) 0f else playerVolume
                            refreshStateSnapshot()
                        }
                        "audio" -> cycleTrack("audio")
                        "sub" -> cycleTrack("sub")
                    }
                    "sub-add" -> {
                        if (arg1.isNotEmpty()) {
                            // Le média est rechargé avec le nouveau fichier de sous-titres : les groupes de
                            // pistes changent d'id, donc les choix d'avant tombent. On garde la piste audio
                            // (même numéro, ordre du conteneur) et on choisit le sous-titre ajouté.
                            val selectedAudio = currentTrackRefs.firstOrNull { it.trackType == "audio" && it.isSelected }
                            // Déjà chargé (et ses pistes connues) : on le choisit, sans tout recharger.
                            if (externalSubUrls.contains(arg1)) {
                                val child = externalSubUrls.indexOf(arg1) + 1
                                val loaded = currentTrackRefs.firstOrNull { it.trackType == "sub" && it.child == child }
                                if (loaded != null) {
                                    selectTrackByTypeAndId("sub", loaded.id.toString())
                                    return@post
                                }
                            } else {
                                externalSubUrls.add(0, arg1)
                            }
                            // Pistes pas encore connues (média en cours de chargement) : on garde le choix
                            // audio déjà en attente plutôt que de l'effacer.
                            if (selectedAudio != null) pendingAid = selectedAudio.id.toString()
                            pendingSid = ""
                            pendingSubUrl = arg1
                            val pos = p.currentPosition.coerceAtLeast(0L)
                            val wasPlaying = p.playWhenReady
                            p.trackSelectionParameters = p.trackSelectionParameters
                                .buildUpon()
                                .clearOverridesOfType(C.TRACK_TYPE_AUDIO)
                                .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                                .build()
                            p.setMediaItem(buildMediaItem(currentUrl, externalSubUrls), pos)
                            p.prepare()
                            p.playWhenReady = wasPlaying
                            refreshStateSnapshot()
                        }
                    }
                }
            }
        }

        @JavascriptInterface
        fun setProperty(name: String, value: String) {
            // Le style des ASS est retenu tout de suite, même avant que le lecteur existe (premier film).
            if (name == "kaona-sub-style") rememberAssStyle(value)
            mainHandler.post {
                val p = exoPlayer ?: return@post
                when (name) {
                    "time-pos" -> {
                        val sec = value.toDoubleOrNull() ?: return@post
                        p.seekTo((sec * 1000.0).toLong().coerceAtLeast(0L))
                        refreshStateSnapshot()
                    }
                    "pause" -> {
                        p.playWhenReady = !(value == "yes" || value == "true")
                        refreshStateSnapshot()
                    }
                    "volume" -> {
                        val vol = (value.toFloatOrNull() ?: 100f).coerceIn(0f, 130f)
                        playerVolume = (vol / 100f).coerceIn(0f, 1f)
                        if (!isMuted && !AudioShare.active) p.volume = playerVolume
                        refreshStateSnapshot()
                    }
                    "speed" -> {
                        val spd = (value.toFloatOrNull() ?: 1.0f).coerceIn(0.25f, 4.0f)
                        p.playbackParameters = PlaybackParameters(spd)
                        refreshStateSnapshot()
                    }
                    "aid" -> selectTrackByTypeAndId("audio", value)
                    "sid" -> selectTrackByTypeAndId("sub", value)
                    "match-frame-rate" -> {
                        val on = (value == "yes" || value == "true" || value == "1")
                        matchFrameRateEnabled = on
                        if (on) {
                            val vFps = resolveEffectiveVideoFps()
                            if (vFps > 0f) {
                                applyFrameRateMatching(vFps)
                            }
                        } else {
                            restoreDisplayFrameRate()
                        }
                        refreshStateSnapshot()
                    }
                    "panscan" -> {
                        val pan = value.toFloatOrNull() ?: 0f
                        playerView?.resizeMode = if (pan > 0.5f) {
                            AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                        } else {
                            AspectRatioFrameLayout.RESIZE_MODE_FIT
                        }
                    }
                    // Les sous-titres au-dessus des commandes de la page tant qu'elles sont là (pixels de l'écran,
                    // 0 quand elles se cachent ; src/app/app.js, syncNativeSubLift). ASS compris : toute la couche monte.
                    "kaona-sub-lift" -> {
                        val px = (value.toFloatOrNull() ?: 0f).coerceIn(0f, 4000f)
                        playerView?.subtitleView?.animate()?.translationY(-px)?.setDuration(220)?.start()
                    }
                    // Le style des sous-titres (Réglages, Sous-titres) : police, taille, couleur, contour,
                    // gras, hauteur. JSON de src/app/app.js (applySubStyle).
                    "kaona-sub-style" -> {
                        val o = try { org.json.JSONObject(value) } catch (_: Exception) { org.json.JSONObject() }
                        val fg = try { Color.parseColor(o.optString("color", "#FFD8DCE6")) } catch (_: Exception) { Color.WHITE }
                        val edge = o.optString("edge", "shadow")
                        val family = when (o.optString("font")) {
                            "serif" -> "serif"
                            "mono" -> "monospace"
                            "condensed" -> "sans-serif-condensed"
                            else -> "sans-serif"
                        }
                        val face = android.graphics.Typeface.create(family, if (o.optBoolean("bold")) android.graphics.Typeface.BOLD else android.graphics.Typeface.NORMAL)
                        playerView?.subtitleView?.apply {
                            setStyle(
                                CaptionStyleCompat(
                                    fg,
                                    if (edge == "box") Color.parseColor("#B3000000") else Color.TRANSPARENT,
                                    Color.TRANSPARENT,
                                    when (edge) {
                                        "outline" -> CaptionStyleCompat.EDGE_TYPE_OUTLINE
                                        "none", "box" -> CaptionStyleCompat.EDGE_TYPE_NONE
                                        else -> CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW
                                    },
                                    Color.parseColor("#E6000000"),
                                    face
                                )
                            )
                            setFixedTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 20f * (o.optInt("size", 100).coerceIn(50, 250) / 100f))
                            setBottomPaddingFraction(0.08f + o.optInt("raise", 0).coerceIn(0, 10) * 0.025f)
                        }
                        // Les ASS (libass) : le style est retenu dans setProperty (même sans lecteur) ; la taille
                        // change tout de suite.
                        assHandler?.render?.setFontScale(assFontScale())
                    }
                    "sub-color" -> {
                        val fgColor = try { Color.parseColor(value) } catch (_: Exception) { Color.WHITE }
                        playerView?.subtitleView?.setStyle(
                            CaptionStyleCompat(
                                fgColor,
                                Color.TRANSPARENT,
                                Color.TRANSPARENT,
                                CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW,
                                Color.parseColor("#E6000000"),
                                null
                            )
                        )
                    }
                }
            }
        }

        @JavascriptInterface
        fun enterImmersiveLandscape() {
            mainHandler.post {
                val act = activityRef ?: return@post
                act.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                WindowCompat.setDecorFitsSystemWindows(act.window, false)
                val controller = WindowInsetsControllerCompat(act.window, act.window.decorView)
                controller.hide(WindowInsetsCompat.Type.systemBars())
                controller.systemBarsBehavior =
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        }

        @JavascriptInterface
        fun exitImmersiveLandscape() {
            mainHandler.post {
                val act = activityRef ?: return@post
                if (isTvMode) {
                    act.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    return@post
                }
                if (act.resources.configuration.smallestScreenWidthDp < 600) {
                    act.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                } else {
                    act.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                }
                val controller = WindowInsetsControllerCompat(act.window, act.window.decorView)
                controller.show(WindowInsetsCompat.Type.systemBars())
                sendWindowInsets()
            }
        }

        @JavascriptInterface
        fun requestInsets() {
            sendWindowInsets()
        }

        @JavascriptInterface
        fun setScreenBrightness(brightness: Float) {
            mainHandler.post {
                val act = activityRef ?: return@post
                val lp = act.window.attributes
                lp.screenBrightness = brightness.coerceIn(0.05f, 1.0f)
                act.window.attributes = lp
            }
        }

        @JavascriptInterface
        fun enterPictureInPicture(): Boolean {
            val act = activityRef ?: return false
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                mainHandler.post {
                    try {
                        val params = PictureInPictureParams.Builder()
                            .setAspectRatio(Rational(16, 9))
                            .build()
                        act.enterPictureInPictureMode(params)
                    } catch (_: Exception) {}
                }
                return true
            }
            return false
        }
    }
}
