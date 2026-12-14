package fr.lucasmoreau.kaona.video.android

import android.animation.ArgbEvaluator
import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.InsetDrawable
import android.graphics.RenderEffect
import android.graphics.Shader
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.TextUtils
import android.util.LruCache
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.view.animation.AccelerateDecelerateInterpolator
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

/**
 * L'Accueil Kaona : l'écran d'accueil de la box, à la place de celui de Google TV (ses recommandations).
 * Sobre : l'heure et la date, « Reprendre » de Kaona Video, les applications, puis, au choix, les films
 * et les séries récemment ajoutés et les favoris.
 *
 * Ses réglages (bouton « Réglages », en haut à droite) : le thème (couleurs vivantes, une couleur fixe ou
 * noir OLED), l'intensité, le mouvement et la luminosité du fond, le format de l'heure et de la date, les
 * rangées affichées, la version (et la recherche d'une mise à jour, celle de Kaona Video), et l'accès aux
 * réglages de la box (Android).
 *
 * Le fond vivant : quatre grands halos flous aux couleurs de ce qui est sélectionné (les quatre coins de
 * l'image d'un film, de la bannière d'une appli), sur une base sombre de la même teinte, qui dérivent.
 *
 * Les titres viennent de l'appli (src/app/app.js, syncHomeItems → home.json).
 *
 * Pour qu'il remplace l'accueil de Google (fait le 06/11, voir KaonaHomeLauncher dans le manifeste) :
 *   adb shell am start -n fr.lucasmoreau.kaona.video.android/.KaonaHome --ez enable_home true
 *   adb shell cmd package set-home-activity fr.lucasmoreau.kaona.video.android/.KaonaHomeLauncher
 *   adb shell pm disable-user --user 0 com.google.android.apps.tv.launcherx
 *   adb shell pm disable-user --user 0 com.google.android.tungsten.setupwraith
 * Retour arrière : pm enable des deux paquets de Google.
 */
class KaonaHome : Activity() {
    private data class Item(val route: String, val title: String, val sub: String, val image: String, val backdrop: String, val progress: Int)
    // Une tuile par écran d'appli (une appli peut en avoir plusieurs : Kaona Video et l'écran du PC).
    private data class App(val pkg: String, val activity: String, val label: String, val banner: Drawable?, val icon: Drawable?)

    private val handler = Handler(Looper.getMainLooper())
    private val io = Executors.newFixedThreadPool(3)
    private val cache = object : LruCache<String, Bitmap>(24 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap) = value.byteCount
    }
    // La box sort de veille avec la TV, l'Accueil s'affiche, le Wi-Fi ne revient que quelques
    // secondes après ; les images (tuiles, fond Unsplash) manquaient et ne revenaient plus. Elles sont
    // gardées sur le disque (affichées tout de suite, même sans réseau), et celles qui n'ont pas pu venir
    // sont redemandées dès que le réseau revient, sinon toutes les 15 secondes.
    private val diskDir by lazy { File(cacheDir, "accueil-images").apply { mkdirs() } }
    private val pending = ArrayList<Triple<ImageView, String, Int>>() // fil principal seulement
    private var photoMissing = false
    private var retries = 0
    private var netCallback: ConnectivityManager.NetworkCallback? = null
    private val retryImages: Runnable = Runnable { retryMissing() }
    private var locale: Locale = Locale.FRANCE
    private lateinit var prefs: SharedPreferences

    private lateinit var root: FrameLayout
    private lateinit var page: LinearLayout
    private lateinit var clock: TextView
    private lateinit var dateLabel: TextView
    private val rows = mutableMapOf<String, Pair<TextView, HorizontalScrollView>>()
    private val rowContent = mutableMapOf<String, LinearLayout>()

    // Le fond vivant : quatre halos, leurs couleurs, et la base sombre.
    private val blobs = mutableListOf<View>()
    private val blobColors = intArrayOf(Color.rgb(90, 70, 190), Color.rgb(150, 70, 160), Color.rgb(50, 90, 170), Color.rgb(110, 60, 140))
    private var baseColor = Color.rgb(24, 20, 44)
    private val animators = mutableListOf<ValueAnimator>()
    private var colorAnim: ValueAnimator? = null
    private var panel: View? = null
    // Le fond animé par la carte graphique (KaonaBackdrop.kt) et le thème « Photos du jour ».
    private lateinit var backdrop: KaonaBackdrop
    private lateinit var photoFront: ImageView
    private lateinit var photoBack: ImageView
    private lateinit var photoShade: View
    private var photos: List<String> = emptyList()
    private var photoCredits: Map<String, String> = emptyMap()
    private var photosKey = ""
    private lateinit var photoCredit: TextView
    private var photoIndex = -1
    private var palette = intArrayOf(Color.rgb(90, 70, 190), Color.rgb(150, 70, 160), Color.rgb(50, 90, 170), Color.rgb(110, 60, 140), Color.rgb(24, 20, 44))
    // La lueur de chaque carte (une copie floue de sa forme, derrière elle).
    private val glows = HashMap<View, View>()
    private val rings = HashMap<View, View>()
    // Ce que gauche et droite font sur chaque ligne des réglages.
    private val adjusters = HashMap<View, (Int) -> Unit>()

    // La taille de l'Accueil Kaona (réglable) : 100 % chez l'administrateur, assis près de l'écran ; 115 %
    // ailleurs, lisible depuis le canapé.
    private val uiScale: Float get() = (if (::prefs.isInitialized) prefs.getInt("ui_scale", if (prefs.getBoolean("admin", false)) 100 else 115) else 100) / 100f
    private fun dp(v: Float) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v * uiScale, resources.displayMetrics).toInt()

    // --- Réglages de l'accueil (SharedPreferences « kaona_home ») -----------------------------------
    // L'effet du fond (EFFECTS) ; les couleurs : celles de la sélection, ou une palette fixe (FIXED).
    private val effect: String get() {
        prefs.getString("effect", null)?.let { e -> if (EFFECTS.any { it.first == e }) return e }
        // Réglage d'avant : « theme » (living, fixed, oled) ou « bg ».
        return when (prefs.getString("theme", prefs.getString("bg", "living"))) { "oled" -> "oled"; else -> "aurora" }
    }
    private val follow get() = prefs.getBoolean("follow", prefs.getString("theme", "living") != "fixed")
    private val theme get() = if (effect == "oled") "oled" else if (follow) "living" else "fixed"
    private fun level(key: String, def: Int) = prefs.getInt(key, def).coerceIn(0, 10)
    private fun shown(section: String) = prefs.getBoolean("show_$section", true)
    private val fixedIndex get() = prefs.getInt("fixed", 0).coerceIn(0, FIXED.size - 1)
    private val clock24 get() = prefs.getBoolean("clock24", true)
    // La luminosité des photos (fonds Bing et Unsplash) : 90 % par défaut, de 30 à 100 %.
    private val photoLight get() = prefs.getInt("photo_light", 9).coerceIn(3, 10) / 10f
    private val wallTheme get() = prefs.getString("wall_theme", "nature").takeIf { t -> WALL_THEMES.any { it.first == t } } ?: "nature"

    private val dateStyle get() = prefs.getInt("date", 0).coerceIn(0, DATE_STYLES.size - 1)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Ouvert avec --ez enable_home true|false (adb) : devient l'accueil, ou ne l'est plus. adb ne peut
        // pas activer le composant d'une appli publiée ; l'appli le peut pour elle-même.
        if (intent?.hasExtra(EXTRA_ENABLE) == true) setAsHome(this, intent.getBooleanExtra(EXTRA_ENABLE, false))
        window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
        prefs = getSharedPreferences("kaona_home", Context.MODE_PRIVATE)

        root = FrameLayout(this).apply { setBackgroundColor(baseColor) }
        page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(48f), dp(30f), 0, dp(36f))
            clipChildren = false
            clipToPadding = false
        }

        // En haut : l'heure, la date ; à droite, les réglages de l'accueil.
        val top = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            // L'heure et la date alignées sur les titres des rangées (« Reprendre sur Kaona »…).
            setPadding(dp(16f), 0, dp(48f), 0)
            // La roue grossit un peu quand elle est choisie : rien ne la rogne.
            clipChildren = false
            clipToPadding = false
        }
        val stamp = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        clock = text(34f, "sans-serif-light", 240).apply { includeFontPadding = false }
        dateLabel = text(14f, "sans-serif", 200).apply { includeFontPadding = false; setPadding(0, dp(2f), 0, 0) }
        stamp.addView(clock)
        stamp.addView(dateLabel)
        top.addView(stamp, LinearLayout.LayoutParams(0, -2, 1f))
        // L'auteur d'une photo Unsplash (les règles d'Unsplash le demandent), sur la ligne de la roue des
        // réglages : il fait partie du haut de l'accueil, jamais par-dessus les tuiles.
        photoCredit = text(10.5f, "sans-serif", 170).apply { visibility = View.INVISIBLE; setPadding(0, 0, dp(14f), 0) }
        top.addView(photoCredit, LinearLayout.LayoutParams(-2, -2).apply { gravity = Gravity.CENTER_VERTICAL })
        // Les réglages de l'accueil : une roue crantée dessinée (pas un émoji). Les paramètres de Google
        // TV sont tout en bas de ces réglages.
        top.addView(gearButton { openPanel() }, LinearLayout.LayoutParams(dp(44f), dp(44f)).apply { gravity = Gravity.CENTER_VERTICAL })
        page.addView(top)

        for ((key, label) in SECTIONS) {
            val title = rowTitle(label)
            page.addView(title, LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(if (key == "resume") 24f else 12f) })
            val content = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(dp(6f), dp(12f), dp(48f), dp(14f))
                clipChildren = false
                clipToPadding = false
            }
            val scroll = hScroll(content)
            page.addView(scroll)
            rows[key] = title to scroll
            rowContent[key] = content
        }

        val scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            isFillViewport = true
            clipChildren = false
            addView(page)
        }
        root.addView(scroll, FrameLayout.LayoutParams(-1, -1))
        setContentView(root)
        buildBlobs()
        buildBackdrop()
        // Juste après un changement de taille : les réglages reviennent, sur la ligne « Taille ».
        if (prefs.getBoolean("reopen_size", false)) {
            prefs.edit().remove("reopen_size").apply()
            handler.post { openPanel(true) }
        }
    }

    private fun buildBackdrop() {
        val w = resources.displayMetrics.widthPixels
        val h = resources.displayMetrics.heightPixels
        // Les photos, en fondu l'une sur l'autre, sous un voile qui garde le texte lisible.
        fun photo() = ImageView(this).apply { scaleType = ImageView.ScaleType.CENTER_CROP; alpha = 0f; visibility = View.GONE }
        photoBack = photo()
        photoFront = photo()
        photoShade = View(this).apply {
            background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(Color.argb(150, 0, 0, 0), Color.argb(90, 0, 0, 0), Color.argb(170, 0, 0, 0)))
            visibility = View.GONE
        }
        root.addView(photoBack, 0, FrameLayout.LayoutParams(-1, -1))
        root.addView(photoFront, 1, FrameLayout.LayoutParams(-1, -1))
        root.addView(photoShade, 2, FrameLayout.LayoutParams(-1, -1))
        // Le fond animé, dessiné à mi-définition puis agrandi.
        backdrop = KaonaBackdrop(this).apply {
            pivotX = 0f
            pivotY = 0f
            scaleX = 2f
            scaleY = 2f
            visibility = View.GONE
        }
        root.addView(backdrop, 0, FrameLayout.LayoutParams((w + 1) / 2, (h + 1) / 2, Gravity.TOP or Gravity.START))
    }

    // L'écran de veille de l'accueil : après « ss_after » minutes sans toucher à la télécommande
    // (4 par défaut, 0 pour jamais : la veille de la box prend alors le relais, plus tard).
    private var lastInput = 0L
    private val idleCheck = object : Runnable {
        override fun run() {
            val min = prefs.getInt("ss_after", 4)
            if (min > 0 && panel == null && android.os.SystemClock.elapsedRealtime() - lastInput >= min * 60_000L) {
                lastInput = android.os.SystemClock.elapsedRealtime()
                try { startActivity(Intent(this@KaonaHome, KaonaScreensaverActivity::class.java)) } catch (_: Exception) {}
            }
            handler.postDelayed(this, 15_000L)
        }
    }

    override fun onResume() {
        super.onResume()
        shown = this
        // Réglage « Au démarrage : Kaona Video » : le bouton Accueil mène droit à Kaona Video. L'Accueil
        // Kaona ne s'affiche que demandé (show_home, depuis les Réglages de Kaona Video).
        if (prefs.getBoolean("open_video", false) && intent?.getBooleanExtra(EXTRA_SHOW_HOME, false) != true) {
            try {
                startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
            } catch (_: Exception) {}
        }
        intent?.removeExtra(EXTRA_SHOW_HOME)
        lastInput = android.os.SystemClock.elapsedRealtime()
        handler.removeCallbacks(idleCheck)
        handler.postDelayed(idleCheck, 15_000L)
        UiRefresh.apply(this)
        tickClock()
        retries = 0
        pending.clear()
        loadItems()
        loadApps()
        applyBackground()
        watchNetwork()
    }

    override fun onPause() {
        if (shown === this) shown = null
        unwatchNetwork()
        handler.removeCallbacksAndMessages(null)
        stopDrift()
        backdrop.stop()
        super.onPause()
    }

    override fun onDestroy() {
        io.shutdownNow()
        super.onDestroy()
    }

    // Accueil pressé alors qu'on y est déjà : les réglages se ferment, retour au début des rangées.
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        closePanel()
        rows.values.forEach { it.second.smoothScrollTo(0, 0) }
        firstCard()?.requestFocus()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        lastInput = android.os.SystemClock.elapsedRealtime()
        if (event.keyCode == KeyEvent.KEYCODE_BACK) {
            if (event.action == KeyEvent.ACTION_UP && panel != null) closePanel()
            return true // rien derrière l'accueil
        }
        // Dans les réglages : gauche et droite règlent la ligne choisie.
        if (panel != null && event.action == KeyEvent.ACTION_DOWN &&
            (event.keyCode == KeyEvent.KEYCODE_DPAD_LEFT || event.keyCode == KeyEvent.KEYCODE_DPAD_RIGHT)
        ) {
            val adjust = currentFocus?.let { adjusters[it] }
            if (adjust != null) {
                adjust(if (event.keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) 1 else -1)
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    // La première carte affichée (dans son support, avec sa lueur).
    private fun firstCard(): View? = SECTIONS.map { it.first }.filter { shown(it) }
        .mapNotNull { (rowContent[it]?.getChildAt(0) as? FrameLayout)?.getChildAt(1) }.firstOrNull()

    private fun text(sp: Float, face: String, alpha: Int) = TextView(this).apply {
        setTextColor(Color.argb(alpha, 255, 255, 255))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sp * uiScale)
        typeface = Typeface.create(face, Typeface.NORMAL)
    }

    private fun rowTitle(label: String) = text(13f, "sans-serif-medium", 210).apply {
        text = label
        letterSpacing = 0.04f
        // Aligné sur le bord gauche des cartes : la marge de la rangée (6) et celle de la lueur (10).
        setPadding(dp(16f), 0, 0, 0)
    }

    private fun hScroll(row: LinearLayout) = HorizontalScrollView(this).apply {
        isHorizontalScrollBarEnabled = false
        clipToPadding = false
        clipChildren = false
        addView(row)
    }

    // Un bouton rond avec la roue crantée de ShortcutGlyph : blanche au repos, noire sur fond blanc
    // quand il est choisi (comme les autres boutons de l'accueil).
    private fun gearButton(onClick: () -> Unit) = FrameLayout(this).apply {
        val glyph = ShortcutGlyph("settings", resources.displayMetrics.density * uiScale)
        background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.argb(40, 255, 255, 255)) }
        addView(View(this@KaonaHome).apply { background = glyph }, FrameLayout.LayoutParams(dp(24f), dp(24f), Gravity.CENTER))
        isFocusable = true
        isClickable = true
        contentDescription = "Réglages de l’accueil"
        setOnClickListener { onClick() }
        setOnFocusChangeListener { v, has ->
            (v.background as? GradientDrawable)?.setColor(if (has) Color.WHITE else Color.argb(40, 255, 255, 255))
            glyph.colorFilter = if (has) android.graphics.PorterDuffColorFilter(Color.BLACK, android.graphics.PorterDuff.Mode.SRC_IN) else null
            glyph.invalidateSelf()
            v.animate().scaleX(if (has) 1.08f else 1f).scaleY(if (has) 1.08f else 1f).setDuration(140).start()
        }
    }

    // Une carte. Choisie : un peu plus grande, un liseré blanc posé à cheval sur son bord (au-dessus de la
    // carte, pas dedans : il couvre aussi le pixel adouci du bord, rien de l'image ne dépasse), et une
    // lueur blanche égale tout autour (une copie floue de sa forme, derrière elle).
    private fun card(w: Float, h: Float, colorsOf: () -> IntArray?, onClick: () -> Unit): FrameLayout {
        val radius = dp(10f).toFloat()
        val frame = FrameLayout(this).apply {
            isFocusable = true
            isClickable = true
            clipToOutline = true
            outlineProvider = android.view.ViewOutlineProvider.BACKGROUND
            background = GradientDrawable().apply {
                cornerRadius = radius
                setColor(Color.TRANSPARENT)
            }
            setOnClickListener { onClick() }
            setOnFocusChangeListener { v, has ->
                val k = if (has) 1.05f else 1f
                v.animate().scaleX(k).scaleY(k).setDuration(160).start()
                glows[v]?.animate()?.alpha(if (has) 0.5f else 0f)?.scaleX(k)?.scaleY(k)?.setDuration(200)?.start()
                rings[v]?.animate()?.alpha(if (has) 1f else 0f)?.scaleX(k)?.scaleY(k)?.setDuration(160)?.start()
                if (has) colorsOf()?.let { focusColors(it) }
            }
        }
        frame.layoutParams = FrameLayout.LayoutParams(dp(w), dp(h), Gravity.CENTER)
        return frame
    }

    // La carte dans sa rangée, avec sa lueur derrière elle.
    private fun place(row: LinearLayout, c: FrameLayout) {
        val pad = dp(10f)
        val lp = c.layoutParams as FrameLayout.LayoutParams
        val holder = FrameLayout(this).apply { clipChildren = false; clipToPadding = false }
        val glow = View(this).apply {
            background = InsetDrawable(GradientDrawable().apply { cornerRadius = dp(12f).toFloat(); setColor(Color.WHITE) }, pad)
            alpha = 0f
            if (android.os.Build.VERSION.SDK_INT >= 31) setRenderEffect(RenderEffect.createBlurEffect(pad * 0.9f, pad * 0.9f, Shader.TileMode.DECAL))
        }
        holder.addView(glow, FrameLayout.LayoutParams(lp.width + 2 * pad, lp.height + 2 * pad, Gravity.CENTER))
        holder.addView(c)
        // Le liseré : un point de large (2 px sur la box), centré sur le bord de la carte, par-dessus elle.
        val px = resources.displayMetrics.density.toInt().coerceAtLeast(1)
        val e = (px / 2).coerceAtLeast(1)
        val ring = View(this).apply {
            background = GradientDrawable().apply {
                cornerRadius = dp(10f) + e.toFloat()
                setStroke(px, Color.argb(225, 255, 255, 255))
            }
            alpha = 0f
            isFocusable = false
        }
        holder.addView(ring, FrameLayout.LayoutParams(lp.width + 2 * e, lp.height + 2 * e, Gravity.CENTER))
        glows[c] = glow
        rings[c] = ring
        row.addView(holder, LinearLayout.LayoutParams(lp.width + 2 * pad, lp.height + 2 * pad).apply { rightMargin = dp(2f) })
    }

    private fun tickClock() {
        val now = Date()
        clock.text = SimpleDateFormat(if (clock24) "HH:mm" else "h:mm a", locale).format(now)
        val pattern = DATE_STYLES[dateStyle].second
        dateLabel.visibility = if (pattern.isEmpty()) View.GONE else View.VISIBLE
        if (pattern.isNotEmpty()) dateLabel.text = SimpleDateFormat(pattern, locale).format(now).replaceFirstChar { it.titlecase(locale) }
        handler.postDelayed({ tickClock() }, 15_000L)
    }

    private fun parseItems(arr: JSONArray?): List<Item> =
        if (arr == null) emptyList() else (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            Item(o.optString("route"), o.optString("title"), o.optString("sub"), o.optString("image"), o.optString("backdrop"), o.optInt("progress"))
        }

    private fun loadItems() {
        val obj = try { JSONObject(File(filesDir, HOME_FILE).readText()) } catch (_: Exception) { JSONObject() }
        locale = if (obj.optString("lang").startsWith("en")) Locale.UK else Locale.FRANCE
        fillWide("resume", parseItems(obj.optJSONArray("items")))
        fillPosters("movies", parseItems(obj.optJSONArray("movies")))
        fillPosters("series", parseItems(obj.optJSONArray("series")))
        fillPosters("favorites", parseItems(obj.optJSONArray("favorites")))
        fillPosters("upcoming", parseItems(obj.optJSONArray("upcoming")))
    }

    private fun showRow(key: String, has: Boolean) {
        val v = if (has && shown(key)) View.VISIBLE else View.GONE
        rows[key]?.first?.visibility = v
        rows[key]?.second?.visibility = v
    }

    // « Reprendre » : des images larges avec le titre et la progression.
    private fun fillWide(key: String, items: List<Item>) {
        val row = rowContent[key] ?: return
        row.removeAllViews()
        showRow(key, items.isNotEmpty())
        for (it in items) {
            val img = ImageView(this).apply { scaleType = ImageView.ScaleType.CENTER_CROP }
            val c = card(208f, 117f, { colorsOfImage(it.image) }) { openKaona(it.route) }
            c.addView(img, 0, FrameLayout.LayoutParams(-1, -1))
            val shade = View(this).apply {
                background = GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, intArrayOf(Color.argb(220, 0, 0, 0), Color.TRANSPARENT))
            }
            c.addView(shade, FrameLayout.LayoutParams(-1, dp(70f), Gravity.BOTTOM))
            val label = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(10f), 0, dp(10f), dp(9f))
            }
            label.addView(text(13f, "sans-serif-medium", 255).apply { text = it.title; maxLines = 1; ellipsize = TextUtils.TruncateAt.END })
            if (it.sub.isNotEmpty()) label.addView(text(10.5f, "sans-serif", 190).apply { text = it.sub; maxLines = 1; ellipsize = TextUtils.TruncateAt.END })
            c.addView(label, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
            if (it.progress in 1..99) {
                val bar = FrameLayout(this).apply { setBackgroundColor(Color.argb(70, 255, 255, 255)) }
                bar.addView(View(this).apply { setBackgroundColor(Color.WHITE) }, FrameLayout.LayoutParams(dp(208f) * it.progress / 100, -1))
                c.addView(bar, FrameLayout.LayoutParams(-1, dp(3f), Gravity.BOTTOM))
            }
            place(row, c)
            loadInto(img, it.image, dp(208f) * 2)
        }
    }

    // Films, séries et favoris : des affiches.
    private fun fillPosters(key: String, items: List<Item>) {
        val row = rowContent[key] ?: return
        row.removeAllViews()
        showRow(key, items.isNotEmpty())
        for (it in items) {
            val img = ImageView(this).apply { scaleType = ImageView.ScaleType.CENTER_CROP }
            val c = card(104f, 156f, { colorsOfImage(it.image) }) { openKaona(it.route) }
            c.addView(img, 0, FrameLayout.LayoutParams(-1, -1))
            if (it.sub.isNotEmpty() && key == "upcoming") {
                // La date de sortie, sur un voile en bas de l'affiche.
                c.addView(View(this).apply {
                    background = GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, intArrayOf(Color.argb(210, 0, 0, 0), Color.TRANSPARENT))
                }, FrameLayout.LayoutParams(-1, dp(46f), Gravity.BOTTOM))
                c.addView(text(8.5f, "sans-serif-medium", 240).apply {
                    text = it.sub
                    maxLines = 2
                    setLineSpacing(0f, 0.95f)
                    setPadding(dp(6f), 0, dp(6f), dp(6f))
                }, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
            }
            place(row, c)
            loadInto(img, it.image, dp(104f) * 2)
        }
    }

    private fun loadApps() {
        val pm = packageManager
        val list = pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LEANBACK_LAUNCHER), 0)
            .map { r -> App(r.activityInfo.packageName, r.activityInfo.name, r.loadLabel(pm).toString(), r.activityInfo.loadBanner(pm), r.loadIcon(pm)) }
            .distinctBy { it.pkg + "/" + it.activity }
            // Kaona d'abord, puis l'ordre alphabétique.
            .sortedWith(compareBy<App> { !it.pkg.startsWith("fr.lucasmoreau.kaona") }.thenBy { it.label.lowercase(locale) })
        val row = rowContent["apps"] ?: return
        row.removeAllViews()
        showRow("apps", list.isNotEmpty())
        for (app in list) {
            val art = app.banner ?: app.icon
            // Les couleurs de la bannière, lues une fois sur une copie (pas sur celle affichée).
            val colors by lazy { art?.let { colorsOfDrawable(it) } }
            val c = card(152f, 86f, { colors }) { openApp(app.pkg, app.activity) }
            if (app.banner != null) {
                c.addView(ImageView(this).apply {
                    scaleType = ImageView.ScaleType.FIT_XY
                    setImageDrawable(app.banner)
                }, 0, FrameLayout.LayoutParams(-1, -1))
            } else {
                val box = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.CENTER
                }
                box.addView(ImageView(this).apply { setImageDrawable(app.icon) }, LinearLayout.LayoutParams(dp(36f), dp(36f)))
                box.addView(text(11f, "sans-serif", 220).apply {
                    text = app.label
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                    setPadding(dp(8f), dp(4f), dp(8f), 0)
                })
                c.addView(box, 0, FrameLayout.LayoutParams(-1, -1))
            }
            place(row, c)
        }
        // Les raccourcis ajoutés (une entrée HDMI, une page de Kaona, un paramètre), puis la tuile « + ».
        for (s in shortcuts()) place(row, shortcutTile(s))
        val plus = card(86f, 86f, { null }) { openShortcutPanel() }
        plus.addView(text(30f, "sans-serif-light", 220).apply { text = "+"; gravity = Gravity.CENTER }, FrameLayout.LayoutParams(-1, -1))
        (plus.background as? GradientDrawable)?.setColor(Color.argb(46, 255, 255, 255))
        place(row, plus)
        if (panel == null && (currentFocus == null || currentFocus?.isShown != true)) firstCard()?.requestFocus()
    }

    // --- Les raccourcis (préférence « shortcuts », JSON) ----------------------------------------------

    private data class Shortcut(val type: String, val value: String, val line1: String, val line2: String)

    private fun shortcuts(): List<Shortcut> = try {
        val arr = JSONArray(prefs.getString("shortcuts", "[]"))
        (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }.map {
            Shortcut(it.optString("type"), it.optString("value"), it.optString("line1"), it.optString("line2"))
        }
    } catch (_: Exception) {
        emptyList()
    }

    private fun saveShortcuts(list: List<Shortcut>) {
        val arr = JSONArray()
        list.forEach { arr.put(JSONObject().put("type", it.type).put("value", it.value).put("line1", it.line1).put("line2", it.line2)) }
        prefs.edit().putString("shortcuts", arr.toString()).apply()
    }

    // Les couleurs d'un raccourci, selon ce qu'il ouvre : HDMI en graphite, Kaona en indigo, paramètres en gris.
    private fun shortcutColors(type: String): Pair<Int, Int> = when (type) {
        "hdmi" -> Color.rgb(58, 66, 82) to Color.rgb(24, 29, 40)
        "kaona" -> Color.rgb(46, 40, 150) to Color.rgb(28, 22, 92)
        "app" -> Color.rgb(36, 52, 96) to Color.rgb(16, 22, 46)
        else -> Color.rgb(64, 64, 74) to Color.rgb(30, 30, 36)
    }

    // La tuile d'un raccourci : la même famille que les bannières Kaona (orbe doux, deux lignes).
    private fun shortcutTile(s: Shortcut): FrameLayout {
        val (c0, c1) = shortcutColors(s.type)
        val pal = intArrayOf(c0, c1, c0, c1, Color.rgb(Color.red(c1) / 2, Color.green(c1) / 2, Color.blue(c1) / 2))
        val c = card(152f, 86f, { pal }) { openShortcut(s) }
        (c.background as? GradientDrawable)?.apply {
            orientation = GradientDrawable.Orientation.TL_BR
            colors = intArrayOf(c0, c1)
        }
        // Le pictogramme : l'orbe doux de Kaona pour une page de Kaona Video, la prise HDMI pour une entrée
        // de la télé, un engrenage pour un paramètre, l'icône de l'appli pour une page d'une autre appli.
        val appIcon = if (s.type == "app") try { packageManager.getApplicationIcon(appLink(s.value).first) } catch (_: Exception) { null } else null
        val glyph = View(this).apply {
            background = if (appIcon != null) appIcon else if (s.type == "kaona") GradientDrawable().apply {
                gradientType = GradientDrawable.RADIAL_GRADIENT
                gradientRadius = dp(15f).toFloat()
                colors = intArrayOf(Color.argb(250, 246, 242, 255), Color.argb(120, 246, 242, 255), Color.TRANSPARENT)
            } else ShortcutGlyph(s.type, resources.displayMetrics.density * uiScale)
        }
        c.addView(glyph, FrameLayout.LayoutParams(dp(34f), dp(34f), Gravity.CENTER_VERTICAL or Gravity.START).apply { leftMargin = dp(14f) })
        val lines = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_VERTICAL }
        lines.addView(text(14f, "sans-serif-medium", 255).apply { text = s.line1; maxLines = 1; ellipsize = TextUtils.TruncateAt.END })
        if (s.line2.isNotEmpty()) lines.addView(text(11.5f, "sans-serif-light", 225).apply { text = s.line2; maxLines = 1; ellipsize = TextUtils.TruncateAt.END })
        c.addView(lines, FrameLayout.LayoutParams(-1, -1).apply { leftMargin = dp(58f); rightMargin = dp(8f) })
        return c
    }

    private fun openShortcut(s: Shortcut) {
        when (s.type) {
            "hdmi" -> {
                android.widget.Toast.makeText(this, "Passage sur ${s.line1}${if (s.line2.isNotEmpty()) " · " + s.line2 else ""}…", android.widget.Toast.LENGTH_SHORT).show()
                LgTv.switchToInput(this, s.value) { ok, msg ->
                    if (!ok) runOnUiThread { android.widget.Toast.makeText(this, "La télé n’a pas changé d’entrée : $msg", android.widget.Toast.LENGTH_LONG).show() }
                }
            }
            "kaona" -> openKaona(s.value)
            "app" -> openAppLink(s)
            else -> openSystemSettings(s.value)
        }
    }

    // Un raccourci « app » vaut « paquet|adresse » : la page d'une autre appli, ouverte par son lien direct
    // (les replays d'une série dans une appli de télé, par exemple). Sans l'appli, rien ; si elle refuse le lien, son accueil.
    private fun appLink(value: String): Pair<String, String> =
        value.substringBefore('|') to value.substringAfter('|', "")

    private fun openAppLink(s: Shortcut) {
        // Un raccourci déjà posé suit l'adresse à jour de APP_LINKS (même appli, même titre) quand elle y figure,
        // sinon celle qu'il a gardée.
        val (pkg, saved) = appLink(s.value)
        val uri = APP_LINKS.firstOrNull { appLink(it.value).first == pkg && it.line1 == s.line1 }?.let { appLink(it.value).second } ?: saved
        val view = Intent(Intent.ACTION_VIEW, Uri.parse(uri)).setPackage(pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            startActivity(view)
        } catch (_: Exception) {
            openApp(pkg)
        }
    }

    // Les pages d'autres applis proposées dans « Ajouter un raccourci », si l'appli est installée sur la box.
    // Chacune : Shortcut("app", "<paquet>|<lien direct>", "<titre>", "<sous-titre>"). Aucune par défaut : la
    // section « Replays » n'apparaît que si la liste en contient une dont l'appli est installée.
    private val APP_LINKS = emptyList<Shortcut>()

    // Le panneau « Ajouter un raccourci » : les entrées HDMI de la télé LG (si elle est reliée), des pages de
    // Kaona Video, des paramètres de la box.
    private fun openShortcutPanel() {
        if (panel != null) return
        beforePanel = currentFocus
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(22f), dp(20f), dp(22f), dp(20f)) }
        box.addView(text(18f, "sans-serif-medium", 255).apply { text = "Ajouter un raccourci" })
        box.addView(text(11.5f, "sans-serif", 170).apply { text = "OK pour l’ajouter à la rangée Applications, Retour pour fermer"; setPadding(0, dp(4f), 0, dp(10f)) })
        fun heading(label: String) = box.addView(text(11f, "sans-serif-medium", 150).apply {
            text = label.uppercase(locale)
            letterSpacing = 0.08f
            setPadding(dp(12f), dp(12f), 0, dp(4f))
        })
        var first: View? = null
        fun option(s: Shortcut, parent: LinearLayout = box): TextView {
            val t = text(13.5f, "sans-serif", 235)
            t.text = if (s.line2.isNotEmpty()) "${s.line1}  ·  ${s.line2}" else s.line1
            t.setPadding(dp(12f), dp(9f), dp(12f), dp(9f))
            t.background = GradientDrawable().apply { cornerRadius = dp(9f).toFloat(); setColor(Color.TRANSPARENT) }
            t.isFocusable = true
            t.isClickable = true
            t.setOnFocusChangeListener { v, has -> ((v.background) as? GradientDrawable)?.setColor(if (has) Color.argb(46, 255, 255, 255) else Color.TRANSPARENT) }
            t.setOnClickListener {
                saveShortcuts(shortcuts() + s)
                closePanel()
                loadApps()
                focusLastShortcut()
                android.widget.Toast.makeText(this, "Raccourci ajouté", android.widget.Toast.LENGTH_SHORT).show()
            }
            parent.addView(t, LinearLayout.LayoutParams(-1, -2))
            if (first == null) first = t
            return t
        }
        if (LgTv.isLinked(this)) {
            heading("Entrées de la télé")
            val hdmi = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            box.addView(hdmi)
            hdmi.addView(text(12f, "sans-serif", 170).apply { text = "Lecture des entrées de la télé…"; setPadding(dp(12f), dp(6f), 0, dp(6f)) })
            LgTv.listInputs(this) { list ->
                runOnUiThread {
                    hdmi.removeAllViews()
                    if (list.isNullOrEmpty()) {
                        hdmi.addView(text(12f, "sans-serif", 170).apply { text = "La télé ne répond pas (éteinte ?)."; setPadding(dp(12f), dp(6f), 0, dp(6f)) })
                    } else {
                        // « HDMI 2 » et le nom que la télé donne à l'appareil branché (PC, PS5…).
                        // L'entrée de cette box elle-même n'a pas besoin de raccourci.
                        val own = LgTv.boxInput(this)
                        for ((id, label, connected) in list) {
                            if (id == own) continue
                            val n = Regex("([0-9]+)").find(id)?.value.orEmpty()
                            val isHdmi = id.startsWith("HDMI", true)
                            val name = if (label.equals(id, true) || label.matches(Regex("(?i)hdmi\\s*_?[0-9]+"))) "" else label
                            val l1 = if (isHdmi) "HDMI $n".trim() else name.ifEmpty { id }
                            val l2 = if (!isHdmi) "" else if (connected) name else if (name.isEmpty()) "rien de branché" else "$name (débranché)"
                            option(Shortcut("hdmi", id, l1, l2), hdmi)
                        }
                    }
                }
            }
        }
        heading("Kaona Player")
        for ((label, route) in listOf("Films" to "#/movies", "Séries" to "#/series", "Animés" to "#/animes", "Mes favoris" to "#/favorites", "Prochainement" to "#/hebdo", "Recherche" to "#/search")) {
            option(Shortcut("kaona", route, label, "Kaona Player"))
        }
        val replays = APP_LINKS.filter { s ->
            try { packageManager.getApplicationInfo(appLink(s.value).first, 0); true } catch (_: Exception) { false }
        }
        if (replays.isNotEmpty()) {
            heading("Replays")
            replays.forEach { option(it) }
        }
        heading("Paramètres de la box")
        for ((label, action) in listOf(
            "Wi-Fi" to Settings.ACTION_WIFI_SETTINGS,
            "Bluetooth" to Settings.ACTION_BLUETOOTH_SETTINGS,
            "Affichage" to Settings.ACTION_DISPLAY_SETTINGS,
            "Son" to Settings.ACTION_SOUND_SETTINGS,
            "Applications" to Settings.ACTION_APPLICATION_SETTINGS,
            "Date et heure" to Settings.ACTION_DATE_SETTINGS,
        )) {
            option(Shortcut("settings", action, label, "Paramètres"))
        }
        val sheet = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            background = GradientDrawable().apply { cornerRadius = dp(18f).toFloat(); setColor(Color.argb(238, 16, 16, 22)) }
            addView(box)
        }
        val holder = FrameLayout(this).apply {
            setBackgroundColor(Color.argb(110, 0, 0, 0))
            addView(sheet, FrameLayout.LayoutParams(dp(420f), -1, Gravity.END).apply { setMargins(0, dp(24f), dp(36f), dp(24f)) })
        }
        root.addView(holder, FrameLayout.LayoutParams(-1, -1))
        panel = holder
        first?.requestFocus()
    }

    private fun openKaona(route: String) {
        try {
            startActivity(
                Intent(this, MainActivity::class.java)
                    .putExtra(MainActivity.EXTRA_ROUTE, route)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            )
        } catch (_: Exception) {}
    }

    private fun openApp(pkg: String, activity: String = "") {
        val pm = packageManager
        val intent = (if (activity.isNotEmpty()) Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LEANBACK_LAUNCHER).setClassName(pkg, activity) else null)
            ?: pm.getLeanbackLaunchIntentForPackage(pkg) ?: pm.getLaunchIntentForPackage(pkg) ?: return
        try {
            startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Exception) {}
    }

    private fun loadInto(view: ImageView, url: String, width: Int) {
        if (!url.startsWith("http")) return
        cache.get(url)?.let { view.setImageBitmap(it); return }
        view.tag = url
        io.execute {
            val bmp = fetch(url, width)
            if (bmp == null) {
                handler.post {
                    if (view.tag == url) pending.add(Triple(view, url, width))
                    scheduleRetry()
                }
                return@execute
            }
            cache.put(url, bmp)
            handler.post {
                if (view.tag == url) view.setImageBitmap(bmp)
                // La carte a déjà le focus : ses couleurs arrivent avec son image.
                if ((view.parent as? View)?.isFocused == true) colorsOfImage(url)?.let { focusColors(it) }
            }
        }
    }

    // --- Les couleurs ----------------------------------------------------------------------------------

    // Quatre teintes, une par coin de l'image (les pixels colorés comptent plus que les gris), rendues
    // vives ; et la base : la teinte d'ensemble, très sombre mais pas noire.
    private fun palette(b: Bitmap): IntArray {
        val s = Bitmap.createScaledBitmap(b, 16, 10, true)
        fun zone(x0: Int, x1: Int, y0: Int, y1: Int): IntArray {
            var r = 0L; var g = 0L; var bl = 0L; var n = 0L
            for (x in x0 until x1) for (y in y0 until y1) {
                val c = s.getPixel(x, y)
                val sat = maxOf(Color.red(c), Color.green(c), Color.blue(c)) - minOf(Color.red(c), Color.green(c), Color.blue(c))
                val w = 1 + sat / 24
                r += Color.red(c) * w; g += Color.green(c) * w; bl += Color.blue(c) * w; n += w
            }
            return intArrayOf((r / n).toInt(), (g / n).toInt(), (bl / n).toInt())
        }
        val zones = listOf(zone(0, 8, 0, 5), zone(8, 16, 0, 5), zone(0, 8, 5, 10), zone(8, 16, 5, 10), zone(0, 16, 0, 10))
        if (s !== b) s.recycle()
        val out = zones.take(4).map { (r, g, b2) ->
            val hsv = FloatArray(3)
            Color.RGBToHSV(r, g, b2, hsv)
            hsv[1] = (hsv[1] * 1.2f).coerceIn(0.18f, 0.82f)
            hsv[2] = (hsv[2] * 0.55f + 0.3f).coerceIn(0.4f, 0.78f)
            Color.HSVToColor(hsv)
        }.toMutableList()
        val (r, g, b2) = zones[4]
        val hsv = FloatArray(3)
        Color.RGBToHSV(r, g, b2, hsv)
        hsv[1] = (hsv[1] * 0.9f).coerceIn(0.15f, 0.7f)
        hsv[2] = 0.2f
        out.add(Color.HSVToColor(hsv))
        return out.toIntArray()
    }

    private fun colorsOfImage(url: String): IntArray? = cache.get(url)?.let { palette(it) }

    // Sur une copie de la bannière : dessiner l'originale en petit la laissait rétrécie à l'écran.
    private fun colorsOfDrawable(d: Drawable): IntArray? = try {
        val copy = (d.constantState?.newDrawable(resources) ?: return null).mutate()
        val b = Bitmap.createBitmap(64, 36, Bitmap.Config.ARGB_8888)
        copy.setBounds(0, 0, 64, 36)
        copy.draw(Canvas(b))
        palette(b).also { b.recycle() }
    } catch (_: Exception) {
        null
    }

    private fun buildBlobs() {
        val size = (maxOf(resources.displayMetrics.widthPixels, resources.displayMetrics.heightPixels) * 0.95f).toInt()
        val spots = listOf(-0.3f to -0.34f, 0.32f to -0.3f, -0.26f to 0.36f, 0.3f to 0.34f)
        spots.forEachIndexed { i, (fx, fy) ->
            val v = View(this).apply {
                background = GradientDrawable().apply {
                    gradientType = GradientDrawable.RADIAL_GRADIENT
                    gradientRadius = size / 2f
                    colors = intArrayOf(blobColors[i], Color.TRANSPARENT)
                    setDither(true)
                }
                translationX = fx * resources.displayMetrics.widthPixels
                translationY = fy * resources.displayMetrics.heightPixels
            }
            root.addView(v, i, FrameLayout.LayoutParams(size, size, Gravity.CENTER))
            blobs.add(v)
        }
    }

    // Le fond : un effet animé (la carte graphique), les halos, les photos du jour, ou noir OLED ; aux
    // couleurs de la sélection ou d'une palette fixe.
    private fun applyBackground() {
        val e = effect
        val shaderOk = backdrop.isSupported
        val useShader = e in listOf("aurora", "silk", "swirl", "liquid") && shaderOk
        val useHalos = e == "halos" || (e in listOf("aurora", "silk", "swirl", "liquid") && !shaderOk)
        val usePhotos = e == "photos" || e == "unsplash"
        val alpha = 0.25f + level("intensity", 6) / 10f * 0.75f
        blobs.forEach { it.visibility = if (useHalos) View.VISIBLE else View.GONE; it.alpha = alpha }
        backdrop.visibility = if (useShader) View.VISIBLE else View.GONE
        listOf(photoFront, photoBack, photoShade).forEach { it.visibility = if (usePhotos) View.VISIBLE else View.GONE }
        if (!usePhotos) photoCredit.visibility = View.INVISIBLE
        backdrop.mode = when (e) { "silk" -> 1; "swirl" -> 2; "liquid" -> 3; else -> 0 }
        backdrop.motion = level("motion", 5) / 10f
        backdrop.intensity = level("intensity", 6) / 10f
        backdrop.brightness = level("brightness", 5) / 10f
        if (!follow) setPalette(fixedPalette(FIXED[fixedIndex].second), animate = false) else paintBlobs()
        stopDrift()
        backdrop.stop()
        handler.removeCallbacks(nextPhoto)
        when {
            e == "oled" -> root.setBackgroundColor(Color.BLACK)
            usePhotos -> { root.setBackgroundColor(Color.BLACK); startPhotos() }
            useShader -> backdrop.start()
            else -> startDrift()
        }
    }

    // --- Photos du jour (Bing : les 16 dernières, en 4K, sans compte), une nouvelle toutes les 2 minutes.
    private val nextPhoto: Runnable = Runnable { showPhoto() }

    private fun startPhotos() {
        val key = if (effect == "unsplash") "unsplash:" + wallTheme else "bing"
        if (key != photosKey) {
            photos = emptyList()
            photoIndex = -1
            photosKey = key
        }
        if (photos.isNotEmpty()) return showPhoto()
        if (effect == "unsplash") {
            // Les fonds Unsplash du thème, préparés par l'appli (home.json, par kaona-api).
            val obj = try { JSONObject(File(filesDir, HOME_FILE).readText()) } catch (_: Exception) { JSONObject() }
            val arr = obj.optJSONObject("wallpapers")?.optJSONArray(wallTheme) ?: JSONArray()
            val credits = HashMap<String, String>()
            photos = (0 until arr.length()).mapNotNull { i ->
                val o = arr.optJSONObject(i) ?: return@mapNotNull null
                val u = o.optString("url")
                if (!u.startsWith("https://images.unsplash.com/")) return@mapNotNull null
                credits[u] = o.optString("author")
                u
            }.shuffled()
            photoCredits = credits
            if (photos.isEmpty()) photoCredit.apply { text = "Les photos Unsplash arrivent à la prochaine ouverture de Kaona Video."; visibility = View.VISIBLE }
            return showPhoto()
        }
        io.execute {
            val list = try {
                (0..1).flatMap { k ->
                    val text = URL("https://www.bing.com/HPImageArchive.aspx?format=js&idx=${k * 8}&n=8&mkt=${if (locale == Locale.UK) "en-GB" else "fr-FR"}").openStream().bufferedReader().use { it.readText() }
                    val arr = JSONObject(text).optJSONArray("images") ?: JSONArray()
                    (0 until arr.length()).mapNotNull { i -> arr.optJSONObject(i)?.optString("urlbase")?.takeIf { it.isNotEmpty() }?.let { "https://www.bing.com${it}_1920x1080.jpg" } }
                }.distinct().shuffled()
            } catch (_: Exception) {
                emptyList()
            }
            handler.post {
                photos = list
                if (effect == "photos") {
                    if (list.isEmpty()) {
                        photoMissing = true
                        scheduleRetry()
                    } else showPhoto()
                }
            }
        }
    }

    private fun showPhoto() {
        if ((effect != "photos" && effect != "unsplash") || photos.isEmpty()) return
        photoIndex = (photoIndex + 1) % photos.size
        val url = photos[photoIndex]
        io.execute {
            val bmp = cache.get(url) ?: fetch(url, 1920)?.also { cache.put(url, it) }
            handler.post {
                if (bmp == null && (effect == "photos" || effect == "unsplash")) {
                    photoMissing = true
                    scheduleRetry()
                    return@post
                }
                if (bmp == null || (effect != "photos" && effect != "unsplash")) return@post
                photoMissing = false
                val who = photoCredits[url].orEmpty()
                photoCredit.text = if (effect == "unsplash" && who.isNotEmpty()) "Photo : $who, Unsplash" else ""
                photoCredit.visibility = if (photoCredit.text.isNullOrEmpty()) View.INVISIBLE else View.VISIBLE
                // Les deux photos gardent leur place sous le voile : la nouvelle va sur celle qui est
                // cachée, puis l'une apparaît pendant que l'autre s'efface.
                val incoming = photoBack
                photoBack = photoFront
                photoFront = incoming
                photoFront.setImageBitmap(bmp)
                photoFront.animate().alpha(photoLight).setDuration(1500).start()
                photoBack.animate().alpha(0f).setDuration(1500).start()
                handler.postDelayed(nextPhoto, 120_000L)
            }
        }
    }

    private fun fixedPalette(c: Int): IntArray {
        val hsv = FloatArray(3)
        Color.colorToHSV(c, hsv)
        fun near(shift: Float, sat: Float, v: Float) = Color.HSVToColor(floatArrayOf((hsv[0] + shift + 360f) % 360f, (hsv[1] * sat).coerceIn(0.2f, 0.95f), v))
        return intArrayOf(near(0f, 1f, 0.8f), near(24f, 1.05f, 0.7f), near(-26f, 0.9f, 0.7f), near(48f, 0.8f, 0.6f), near(0f, 0.8f, 0.2f))
    }

    // La luminosité règle la clarté des halos et de la base.
    private fun shaded(c: Int, base: Boolean = false): Int {
        val k = (if (base) 0.5f else 0.3f) + level("brightness", 5) / 10f * (if (base) 0.8f else 0.7f)
        return Color.rgb((Color.red(c) * k).toInt().coerceAtMost(255), (Color.green(c) * k).toInt().coerceAtMost(255), (Color.blue(c) * k).toInt().coerceAtMost(255))
    }

    private fun paintBlobs() {
        blobs.forEachIndexed { i, v -> (v.background as? GradientDrawable)?.colors = intArrayOf(shaded(blobColors[i]), Color.TRANSPARENT) }
        if (effect != "oled" && effect != "photos" && effect != "unsplash") root.setBackgroundColor(shaded(baseColor, base = true))
        palette = intArrayOf(blobColors[0], blobColors[1], blobColors[2], blobColors[3], baseColor)
        backdrop.setPalette(palette)
    }

    private fun focusColors(p: IntArray) {
        if (follow && effect != "oled" && effect != "photos" && effect != "unsplash") setPalette(p, animate = true)
    }

    private fun setPalette(p: IntArray, animate: Boolean) {
        val toBlobs = p.copyOf(4)
        val toBase = p[4]
        colorAnim?.cancel()
        if (!animate) {
            for (i in 0 until 4) blobColors[i] = toBlobs[i]
            baseColor = toBase
            paintBlobs()
            return
        }
        val from = blobColors.copyOf()
        val fromBase = baseColor
        colorAnim = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 1_400L
            addUpdateListener { a ->
                val k = a.animatedValue as Float
                val ev = ArgbEvaluator()
                for (i in 0 until 4) blobColors[i] = ev.evaluate(k, from[i], toBlobs[i]) as Int
                baseColor = ev.evaluate(k, fromBase, toBase) as Int
                paintBlobs()
            }
            start()
        }
    }

    // Le mouvement : 0, immobile ; 10, ample et plus rapide.
    private fun startDrift() {
        val m = level("motion", 5)
        if (m == 0) return
        val amp = m / 5f
        val speed = 0.5f + m / 10f
        blobs.forEachIndexed { i, v ->
            fun drift(prop: String, from: Float, to: Float, ms: Long) {
                val a = ObjectAnimator.ofFloat(v, prop, from, to).apply {
                    duration = (ms / speed).toLong()
                    repeatCount = ValueAnimator.INFINITE
                    repeatMode = ValueAnimator.REVERSE
                    interpolator = AccelerateDecelerateInterpolator()
                }
                a.start()
                animators.add(a)
            }
            val x = v.translationX
            val y = v.translationY
            drift("translationX", x, x + dp(140f) * amp * (if (i % 2 == 0) 1 else -1), 37_000L + i * 9_000L)
            drift("translationY", y, y - dp(90f) * amp * (if (i < 2) -1 else 1), 45_000L + i * 7_000L)
            drift("scaleX", 1f, 1f + 0.22f * amp, 41_000L + i * 8_000L)
            drift("scaleY", 1f, 1f + 0.16f * amp, 51_000L + i * 6_000L)
        }
    }

    private fun stopDrift() {
        animators.forEach { it.cancel() }
        animators.clear()
    }

    // --- Les réglages de l'Accueil Kaona, à la télécommande -------------------------------------------

    private fun openPanel(focusSize: Boolean = false) {
        if (panel != null) return
        beforePanel = currentFocus
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22f), dp(20f), dp(22f), dp(20f))
        }
        box.addView(text(18f, "sans-serif-medium", 255).apply { text = "Réglages de l’accueil" })
        box.addView(text(11.5f, "sans-serif", 170).apply {
            text = "Gauche et droite pour régler, OK pour changer, Retour pour fermer"
            setPadding(0, dp(4f), 0, dp(10f))
        })
        val dots = { v: Int -> "●".repeat(v) + "○".repeat(10 - v) }
        fun heading(label: String) = box.addView(text(11f, "sans-serif-medium", 150).apply {
            text = label.uppercase(locale)
            letterSpacing = 0.08f
            setPadding(dp(12f), dp(12f), 0, dp(4f))
        })
        fun row(label: String, value: () -> String, adjust: (Int) -> Unit): TextView {
            val t = text(13.5f, "sans-serif", 235)
            val refresh = { t.text = if (value().isEmpty()) label else "$label    ${value()}" }
            refresh()
            t.setPadding(dp(12f), dp(9f), dp(12f), dp(9f))
            t.background = GradientDrawable().apply { cornerRadius = dp(9f).toFloat(); setColor(Color.TRANSPARENT) }
            t.isFocusable = true
            t.isClickable = true
            val act: (Int) -> Unit = { d -> adjust(d); refresh(); tickClock(); applyBackground(); loadItems(); loadApps() }
            adjusters[t] = act
            t.setOnClickListener { act(1) }
            t.setOnFocusChangeListener { v, has ->
                ((v.background) as? GradientDrawable)?.setColor(if (has) Color.argb(46, 255, 255, 255) else Color.TRANSPARENT)
            }
            box.addView(t, LinearLayout.LayoutParams(-1, -2))
            return t
        }
        fun cycle(n: Int, cur: Int, d: Int) = ((cur + d) % n + n) % n

        heading("Thème")
        val first = row("Fond", { EFFECTS.first { it.first == effect }.second }) { d ->
            val i = EFFECTS.indexOfFirst { it.first == effect }
            prefs.edit().putString("effect", EFFECTS[cycle(EFFECTS.size, i, d)].first).apply()
        }
        // Le thème des photos Unsplash (fond « Photos Unsplash », écran de veille du même nom).
        row("Photos Unsplash", { WALL_THEMES.first { it.first == wallTheme }.second }) { d ->
            val i = WALL_THEMES.indexOfFirst { it.first == wallTheme }
            prefs.edit().putString("wall_theme", WALL_THEMES[cycle(WALL_THEMES.size, i, d)].first).apply()
        }
        row("Luminosité des photos", { "${(photoLight * 100).toInt()} %" }) { d ->
            prefs.edit().putInt("photo_light", (prefs.getInt("photo_light", 9) + d).coerceIn(3, 10)).apply()
            photoFront.alpha = photoLight
        }
        // Les couleurs : celles de la sélection, ou une des palettes fixes.
        row("Couleurs", { if (follow) "De la sélection" else FIXED[fixedIndex].first }) { d ->
            val i = if (follow) -1 else fixedIndex
            val n = cycle(FIXED.size + 1, i + 1, d) - 1
            if (n < 0) prefs.edit().putBoolean("follow", true).apply() else prefs.edit().putBoolean("follow", false).putInt("fixed", n).apply()
        }
        for ((key, label, def) in listOf(Triple("intensity", "Intensité", 6), Triple("motion", "Mouvement", 5), Triple("brightness", "Luminosité", 5))) {
            row(label, { dots(level(key, def)) }) { d -> prefs.edit().putInt(key, (level(key, def) + d).coerceIn(0, 10)).apply() }
        }
        heading("Démarrage")
        row("Le bouton Accueil ouvre", { if (prefs.getBoolean("open_video", false)) "Kaona Player" else "l’Accueil Kaona" }) {
            prefs.edit().putBoolean("open_video", !prefs.getBoolean("open_video", false)).apply()
        }
        heading("Taille")
        val sizeRow = row("Taille de l’accueil", { "${(uiScale * 100).toInt()} %" }) { d ->
            val now = (uiScale * 100).toInt()
            val next = (now + d * 5).coerceIn(80, 150)
            if (next != now) {
                // Tout l'accueil est redessiné à la nouvelle taille, puis ces réglages se rouvrent ici.
                prefs.edit().putInt("ui_scale", next).putBoolean("reopen_size", true).apply()
                handler.post { recreate() }
            }
        }
        heading("Heure et date")
        row("Heure", { if (clock24) "24 h (21:30)" else "12 h (9:30 PM)" }) { prefs.edit().putBoolean("clock24", !clock24).apply() }
        row("Date", { DATE_STYLES[dateStyle].first }) { d -> prefs.edit().putInt("date", cycle(DATE_STYLES.size, dateStyle, d)).apply() }
        heading("Écran de veille")
        // Au bout de combien de temps sans toucher à la télécommande l'accueil lance l'écran de veille.
        val delays = listOf(2, 3, 4, 5, 10, 15, 0)
        row("Sur l’accueil, après", { prefs.getInt("ss_after", 4).let { if (it == 0) "jamais" else "$it min" } }) { d ->
            val i = delays.indexOf(prefs.getInt("ss_after", 4)).coerceAtLeast(0)
            prefs.edit().putInt("ss_after", delays[cycle(delays.size, i, d)]).apply()
        }
        // Ce que montre la box en veille (KaonaDream.kt lit ces réglages en priorité).
        row("Style", { SCREENSAVERS.first { it.first == (prefs.getString("ss_style", "slides") ?: "slides") }.second }) { d ->
            val i = SCREENSAVERS.indexOfFirst { it.first == (prefs.getString("ss_style", "slides") ?: "slides") }
            prefs.edit().putString("ss_style", SCREENSAVERS[cycle(SCREENSAVERS.size, i, d)].first).apply()
        }
        row("Date sous l’heure", { if (prefs.getBoolean("ss_date", true)) "affichée" else "cachée" }) { prefs.edit().putBoolean("ss_date", !prefs.getBoolean("ss_date", true)).apply() }
        row("Essayer l’écran de veille", { "" }) {
            closePanel()
            try {
                startActivity(Intent(this, KaonaScreensaverActivity::class.java))
            } catch (_: Exception) {}
        }
        val mine = shortcuts()
        if (mine.isNotEmpty()) {
            heading("Raccourcis")
            mine.forEachIndexed { i, s ->
                row("Retirer « ${s.line1}${if (s.line2.isNotEmpty()) " · " + s.line2 else ""} »", { "" }) {
                    saveShortcuts(shortcuts().filterIndexed { j, _ -> j != i })
                    closePanel()
                    loadApps()
                }
            }
        }
        heading("Rangées")
        for ((key, label) in SECTIONS) {
            row(label, { if (shown(key)) "affichée" else "cachée" }) { prefs.edit().putBoolean("show_$key", !shown(key)).apply() }
        }
        heading("La box")
        // L'utilisation de la box, relue chaque seconde tant que les réglages sont ouverts.
        val loadRow = row("Utilisation", { SystemLoad.label(SystemLoad.sample(this)) }) {}
        val tick = object : Runnable {
            override fun run() {
                if (panel == null) return
                loadRow.text = "Utilisation    ${SystemLoad.label(SystemLoad.sample(this@KaonaHome))}"
                handler.postDelayed(this, 1500L)
            }
        }
        handler.postDelayed(tick, 1500L)
        heading("Kaona Player")
        val version = try { packageManager.getPackageInfo(packageName, 0).versionName } catch (_: Exception) { "?" }
        row("Version", { version.orEmpty() }) {}
        row("Rechercher une mise à jour", { "" }) { closePanel(); openKaona("#/maj") }

        // Tout en bas : les vrais paramètres de Google TV et de la box Xiaomi.
        heading("Paramètres de la box")
        row("Tous les paramètres Google TV", { "" }) { closePanel(); openSystemSettings(Settings.ACTION_SETTINGS) }
        for ((label, action) in listOf(
            "Réseau et Internet" to Settings.ACTION_WIFI_SETTINGS,
            "Affichage et son" to Settings.ACTION_DISPLAY_SETTINGS,
            "Télécommandes et accessoires" to Settings.ACTION_BLUETOOTH_SETTINGS,
            "Applications" to Settings.ACTION_APPLICATION_SETTINGS,
            "À propos de la box" to Settings.ACTION_DEVICE_INFO_SETTINGS,
        )) {
            row(label, { "" }) { closePanel(); openSystemSettings(action) }
        }

        val sheet = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            background = GradientDrawable().apply {
                cornerRadius = dp(18f).toFloat()
                setColor(Color.argb(238, 16, 16, 22))
            }
            addView(box)
        }
        val holder = FrameLayout(this).apply {
            setBackgroundColor(Color.argb(110, 0, 0, 0))
            addView(sheet, FrameLayout.LayoutParams(dp(420f), -1, Gravity.END).apply { setMargins(0, dp(24f), dp(36f), dp(24f)) })
        }
        root.addView(holder, FrameLayout.LayoutParams(-1, -1))
        panel = holder
        (if (focusSize) sizeRow else first).requestFocus()
    }

    private fun openSystemSettings(action: String) {
        try {
            startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Exception) {
            try {
                startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: Exception) {}
        }
    }

    private fun closePanel() {
        val p = panel ?: return
        root.removeView(p)
        panel = null
        adjusters.clear()
        // Retour là où l'on était (la tuile « + », par exemple), sinon au début des rangées.
        val back = beforePanel?.takeIf { it.isAttachedToWindow && it.isShown }
        beforePanel = null
        (back ?: firstCard())?.requestFocus()
    }

    // La tuile choisie avant l'ouverture d'un panneau.
    private var beforePanel: View? = null

    // Le dernier raccourci de la rangée Applications (juste avant la tuile « + »).
    private fun focusLastShortcut() {
        val row = rowContent["apps"] ?: return
        ((row.getChildAt(row.childCount - 2) as? FrameLayout)?.getChildAt(1))?.requestFocus()
    }

    private fun fetch(url: String, maxWidth: Int): Bitmap? = try {
        val bytes = imageBytes(url)
        if (bytes == null) null
        else {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            var sample = 1
            while (bounds.outWidth / (sample * 2) >= maxWidth) sample *= 2
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
        }
    } catch (_: Exception) {
        null
    }

    // Une image : celle du disque si elle a moins de trois jours, sinon le réseau (gardée sur le disque) ;
    // le réseau absent, celle du disque même plus vieille.
    private fun imageBytes(url: String): ByteArray? {
        val f = File(diskDir, java.security.MessageDigest.getInstance("SHA-1").digest(url.toByteArray()).joinToString("") { "%02x".format(it) })
        if (f.exists() && System.currentTimeMillis() - f.lastModified() < 3 * 86_400_000L) {
            try { return f.readBytes() } catch (_: Exception) {}
        }
        val net = try {
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                connectTimeout = 6000
                readTimeout = 10000
            }
            try {
                if (conn.responseCode != 200) null else conn.inputStream.use { it.readBytes() }
            } finally {
                conn.disconnect()
            }
        } catch (_: Exception) {
            null
        }
        if (net != null && net.isNotEmpty()) {
            try {
                f.writeBytes(net)
                pruneDisk()
            } catch (_: Exception) {}
            return net
        }
        return if (f.exists()) try { f.readBytes() } catch (_: Exception) { null } else null
    }

    // Au plus 400 images sur le disque : les plus anciennes partent.
    private fun pruneDisk() {
        val files = diskDir.listFiles() ?: return
        if (files.size <= 400) return
        files.sortedBy { it.lastModified() }.take(files.size - 400).forEach { it.delete() }
    }

    // Le réseau validé (Wi-Fi revenu) : ce qui manque est redemandé tout de suite.
    private fun watchNetwork() {
        if (netCallback != null) return
        val cm = getSystemService(ConnectivityManager::class.java) ?: return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                if (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) handler.post { if (pending.isNotEmpty() || photoMissing) retryMissing() }
            }
        }
        try {
            cm.registerDefaultNetworkCallback(cb)
            netCallback = cb
        } catch (_: Exception) {}
    }

    private fun unwatchNetwork() {
        val cb = netCallback ?: return
        netCallback = null
        try { getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(cb) } catch (_: Exception) {}
    }

    // Une nouvelle tentative dans 15 s (au plus 40 d'affilée : dix minutes sans réseau).
    private fun scheduleRetry() {
        if (shown !== this || retries >= 40) return
        handler.removeCallbacks(retryImages)
        handler.postDelayed(retryImages, 15_000L)
    }

    private fun retryMissing() {
        if (shown !== this) return
        handler.removeCallbacks(retryImages)
        retries++
        val again = pending.toList()
        pending.clear()
        for ((view, url, width) in again) if (view.tag == url && view.isAttachedToWindow) loadInto(view, url, width)
        if (photoMissing) {
            photoMissing = false
            handler.removeCallbacks(nextPhoto)
            if (photos.isEmpty()) startPhotos() else showPhoto()
        }
    }

    companion object {
        const val HOME_FILE = "home.json"
        const val EXTRA_SHOW_HOME = "show_home"

        // L'accueil affiché (pour relire ses rangées quand le service « toujours prêt » les met à jour).
        @Volatile private var shown: KaonaHome? = null

        fun reloadIfShown() {
            val h = shown ?: return
            h.runOnUiThread { if (shown === h) h.loadItems() }
        }
        const val EXTRA_ENABLE = "enable_home"

        // Les rangées, dans l'ordre ; chacune se cache dans les réglages de l'accueil.
        private val SECTIONS = listOf(
            "resume" to "Reprendre sur Kaona",
            "apps" to "Applications",
            "movies" to "Films récemment ajoutés",
            "series" to "Séries récemment ajoutées",
            "favorites" to "Mes favoris",
            "upcoming" to "Prochainement",
        )
        private val EFFECTS = listOf(
            "aurora" to "Aurore",
            "silk" to "Soie",
            "swirl" to "Tourbillon",
            "liquid" to "Liquide",
            "halos" to "Halos",
            "photos" to "Photos du jour",
            "unsplash" to "Photos Unsplash",
            "oled" to "Noir OLED",
        )
        val WALL_THEMES = listOf(
            "nature" to "Nature",
            "montagnes" to "Montagnes",
            "ocean" to "Océan",
            "nuit" to "Nuit étoilée",
            "villes" to "Villes la nuit",
            "abstrait" to "Abstrait",
        )
        val SCREENSAVERS = listOf(
            "slides" to "Diaporama des films",
            "clock" to "Heure seule, sur du noir",
            "colors" to "Couleurs des films",
            "photos" to "Photos du jour",
            "unsplash" to "Photos Unsplash",
            "black" to "Noir (écran éteint)",
        )
        private val FIXED = listOf(
            "Lavande" to Color.rgb(140, 110, 255),
            "Océan" to Color.rgb(60, 140, 230),
            "Émeraude" to Color.rgb(50, 190, 140),
            "Ambre" to Color.rgb(240, 160, 60),
            "Carmin" to Color.rgb(220, 70, 80),
            "Rose" to Color.rgb(240, 110, 180),
        )
        private val DATE_STYLES = listOf(
            "Samedi 7 novembre" to "EEEE d MMMM",
            "sam. 7 nov." to "EEE d MMM",
            "07/11" to "dd/MM",
            "Masquée" to "",
        )

        /** L'Accueil Kaona devient (ou cesse d'être) un écran d'accueil possible pour Android. */
        fun setAsHome(ctx: Context, on: Boolean) {
            ctx.packageManager.setComponentEnabledSetting(
                android.content.ComponentName(ctx, "fr.lucasmoreau.kaona.video.android.KaonaHomeLauncher"),
                if (on) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP
            )
        }

        fun isHome(ctx: Context): Boolean =
            ctx.packageManager.getComponentEnabledSetting(
                android.content.ComponentName(ctx, "fr.lucasmoreau.kaona.video.android.KaonaHomeLauncher")
            ) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
    }
}
