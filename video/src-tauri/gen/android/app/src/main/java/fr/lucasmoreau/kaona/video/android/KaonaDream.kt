package fr.lucasmoreau.kaona.video.android

import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ImageView
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * L’écran de veille de Kaona Video : les fonds de la bibliothèque Jellyfin (ou des photos : Bing, Unsplash,
 * un album Google Photos partagé) en fondu lent, avec le logo
 * (ou le titre) du film et l'heure. OK ouvre la fiche du film dans Kaona ; toute autre touche réveille.
 *
 * La liste vient de l'appli (src/app/app.js, syncScreensaver → screensaver.json), renouvelée à chaque
 * démarrage de Kaona. Les images de Jellyfin se chargent sans jeton.
 *
 * Google TV n'a pas de menu pour choisir un écran de veille d'une autre appli ; on le règle une fois :
 * adb shell settings put secure screensaver_components fr.lucasmoreau.kaona.video.android/.KaonaDream
 */
/**
 * Le contenu de l'écran de veille, partagé par la veille de la box (KaonaDream) et par l'écran de
 * veille que l'Accueil Kaona lance après quelques minutes sans toucher à rien (KaonaScreensaverActivity).
 * `show` affiche la vue, `close` ferme l'hôte.
 */
class ScreensaverScene(base: Context, private val show: (View) -> Unit, private val close: () -> Unit) : ContextWrapper(base) {
    // `credit` : une photo (pas un film) ; son auteur ou sa légende remplace le titre, en petit.
    private data class Entry(val route: String, val title: String, val year: Int, val backdrop: String, val logo: String, val credit: String = "")

    // D'où viennent les images (Réglages, Écran de veille) : library, daily, unsplash, gphotos, mix.
    private var source = "library"
    private var album = ""
    private var unsplashKey = ""
    private var unsplashQuery = ""
    // Le style (Réglages, Écran de veille) : slides (le diaporama), clock (l'heure seule, sur du noir,
    // qui se déplace lentement), colors (des taches de couleur des films, floues et lentes, et l'heure).
    private var style = "slides"
    private lateinit var rootView: FrameLayout
    private val blobs = mutableListOf<View>()
    private val blobColors = IntArray(3) { Color.rgb(40, 30, 80) }
    private lateinit var stamp: LinearLayout
    private var stampCorner = 0
    private var slidesShown = 0

    private val handler = Handler(Looper.getMainLooper())
    private var io: ExecutorService? = null
    private var entries: List<Entry> = emptyList()
    private var index = -1
    private var current: Entry? = null
    private var generation = 0

    private lateinit var front: ImageView
    private lateinit var back: ImageView
    private lateinit var logo: ImageView
    private lateinit var title: TextView
    private lateinit var clock: TextView
    private lateinit var dateLabel: TextView
    private var locale: Locale = Locale.FRANCE
    private var overlays: List<View> = emptyList()

    private val slideMs = 20_000L
    private val fadeMs = 1_600L

    private fun dp(v: Float) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, resources.displayMetrics).toInt()

    fun attach() {

        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        rootView = root
        fun photo() = ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            alpha = 0f
        }
        back = photo()
        front = photo()
        root.addView(back, FrameLayout.LayoutParams(-1, -1))
        root.addView(front, FrameLayout.LayoutParams(-1, -1))

        // Un voile sombre en bas à gauche, pour que le logo et l'heure se lisent sur tous les fonds.
        val shade = View(this).apply {
            background = GradientDrawable(
                GradientDrawable.Orientation.BL_TR,
                intArrayOf(Color.argb(200, 0, 0, 0), Color.argb(60, 0, 0, 0), Color.TRANSPARENT)
            )
        }
        root.addView(shade, FrameLayout.LayoutParams(-1, -1))

        logo = ImageView(this).apply {
            scaleType = ImageView.ScaleType.FIT_START
            adjustViewBounds = true
            alpha = 0f
        }
        root.addView(
            logo,
            FrameLayout.LayoutParams(dp(420f), dp(140f), Gravity.BOTTOM or Gravity.START).apply {
                setMargins(dp(56f), 0, 0, dp(48f))
            }
        )

        title = TextView(this).apply {
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 30f)
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            setShadowLayer(12f, 0f, 2f, Color.BLACK)
            alpha = 0f
        }
        root.addView(
            title,
            FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM or Gravity.START).apply {
                setMargins(dp(56f), 0, dp(56f), dp(48f))
            }
        )

        // L'heure et la date en haut à droite. Une marge intérieure : sans elle, l'ombre du texte
        // était coupée sur la droite.
        // L'heure et la date, serrées l'une contre l'autre (sans la marge de police d'Android).
        fun corner(sp: Float, face: String, alpha: Int) = TextView(this).apply {
            setTextColor(Color.argb(alpha, 255, 255, 255))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
            typeface = Typeface.create(face, Typeface.NORMAL)
            setShadowLayer(14f, 0f, 2f, Color.argb(200, 0, 0, 0))
            includeFontPadding = false
            setPadding(dp(12f), dp(2f), dp(12f), dp(2f))
            gravity = Gravity.END
        }
        clock = corner(30f, "sans-serif-light", 235)
        dateLabel = corner(16f, "sans-serif", 210)
        stamp = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.END
            addView(clock)
            addView(dateLabel)
        }
        root.addView(stamp, FrameLayout.LayoutParams(-2, -2))
        placeStamp(0)

        overlays = listOf(shade, logo, title, stamp)
        show(root)
    }

    fun start() {
        val executor = Executors.newSingleThreadExecutor()
        io = executor
        val library = readEntries().shuffled()
        // Les réglages de l'Accueil Kaona (KaonaHome.kt) passent avant ceux de l'appli : le style, et la
        // date sous l'heure.
        val hp = getSharedPreferences("kaona_home", MODE_PRIVATE)
        when (hp.getString("ss_style", null)) {
            "photos" -> { style = "slides"; source = "daily" }
            "unsplash" -> { style = "slides"; source = "kaona-unsplash" }
            "slides" -> { style = "slides"; if (source == "daily") source = "library" }
            "clock" -> style = "clock"
            "colors" -> style = "colors"
            "black" -> style = "black"
        }
        if (!hp.getBoolean("ss_date", true)) dateLabel.visibility = View.GONE
        index = -1
        stampCorner = (0 until CORNERS.size).random()
        placeStamp(stampCorner)
        tickClock()
        val gen = generation
        // « Noir » : rien du tout, l'écran reste noir (l'OLED s'éteint pixel par pixel).
        if (style == "black") {
            overlays.forEach { it.visibility = View.GONE }
            front.visibility = View.GONE
            back.visibility = View.GONE
            return
        }
        if (style == "clock") {
            startClockOnly()
            return
        }
        if (style == "colors") {
            startColors(library)
            return
        }
        if (source == "library") {
            begin(library)
            return
        }
        // Les photos se cherchent sur le réseau (quelques secondes) ; la bibliothèque si rien ne vient.
        executor.execute {
            val photos = try {
                when (source) {
                    "kaona-unsplash" -> kaonaUnsplash(hp.getString("wall_theme", "nature") ?: "nature")
                    "daily", "mix" -> dailyPhotos()
                    "unsplash" -> unsplashPhotos()
                    "gphotos" -> albumPhotos()
                    else -> emptyList()
                }.shuffled()
            } catch (_: Exception) {
                emptyList()
            }
            val list = when {
                source == "mix" -> (library.take(40) + photos).shuffled()
                photos.isNotEmpty() -> photos
                else -> library
            }
            handler.post { if (gen == generation) begin(list) }
        }
    }

    private fun begin(list: List<Entry>) {
        entries = list
        if (entries.isEmpty()) {
            title.text = "Ouvrez Kaolu Player une fois pour préparer l’écran de veille."
            title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
            title.alpha = 1f
        } else {
            showNext(0)
        }
    }

    // --- Style « Horloge seule » : rien que l'heure et la date, grandes et fines, sur du noir. Elles
    // glissent ailleurs chaque minute (OLED), jamais deux fois au même endroit.
    private fun startClockOnly() {
        overlays.filter { it !== stamp }.forEach { it.visibility = View.GONE }
        clock.setTextSize(TypedValue.COMPLEX_UNIT_SP, 64f)
        dateLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
        stamp.alpha = 0.82f
        driftClock(false)
    }

    private fun driftClock(animate: Boolean = true) {
        if (style != "clock") return
        val w = rootView.width.takeIf { it > 0 } ?: resources.displayMetrics.widthPixels
        val h = rootView.height.takeIf { it > 0 } ?: resources.displayMetrics.heightPixels
        val place = {
            stamp.measure(View.MeasureSpec.UNSPECIFIED, View.MeasureSpec.UNSPECIFIED)
            val maxX = (w - stamp.measuredWidth - dp(48f)).coerceAtLeast(dp(48f))
            val maxY = (h - stamp.measuredHeight - dp(40f)).coerceAtLeast(dp(40f))
            stamp.layoutParams = FrameLayout.LayoutParams(-2, -2, Gravity.TOP or Gravity.START).apply {
                leftMargin = (dp(48f)..maxX).random()
                topMargin = (dp(40f)..maxY).random()
            }
            stamp.gravity = Gravity.START
            clock.gravity = Gravity.START
            dateLabel.gravity = Gravity.START
        }
        if (animate) {
            stamp.animate().alpha(0f).setDuration(1200).withEndAction {
                place()
                stamp.animate().alpha(0.82f).setDuration(1500).start()
            }.start()
        } else {
            place()
        }
        handler.postDelayed({ driftClock() }, 60_000L)
    }

    // --- Style « Couleurs » : trois grandes taches floues aux couleurs du film suivant, qui dérivent et
    // se mêlent lentement ; l'heure change de coin chaque minute.
    private fun startColors(library: List<Entry>) {
        overlays.filter { it !== stamp }.forEach { it.visibility = View.GONE }
        front.visibility = View.GONE
        back.visibility = View.GONE
        val size = (maxOf(resources.displayMetrics.widthPixels, resources.displayMetrics.heightPixels) * 1.1f).toInt()
        val spots = listOf(Pair(-0.25f, -0.35f), Pair(0.35f, -0.1f), Pair(-0.05f, 0.4f))
        spots.forEachIndexed { i, (fx, fy) ->
            val g = GradientDrawable().apply {
                gradientType = GradientDrawable.RADIAL_GRADIENT
                gradientRadius = size / 2f
                colors = intArrayOf(blobColors[i], Color.TRANSPARENT)
                setDither(true)
            }
            val v = View(this).apply {
                background = g
                alpha = 0.85f
                translationX = fx * resources.displayMetrics.widthPixels
                translationY = fy * resources.displayMetrics.heightPixels
            }
            rootView.addView(v, 0, FrameLayout.LayoutParams(size, size, Gravity.CENTER))
            blobs.add(v)
            // Chaque tache dérive à son rythme (de 40 à 70 s), sans jamais s'arrêter.
            fun drift(prop: String, from: Float, to: Float, ms: Long) {
                android.animation.ObjectAnimator.ofFloat(v, prop, from, to).apply {
                    duration = ms
                    repeatCount = android.animation.ValueAnimator.INFINITE
                    repeatMode = android.animation.ValueAnimator.REVERSE
                    interpolator = android.view.animation.AccelerateDecelerateInterpolator()
                    start()
                }
            }
            drift("translationX", v.translationX, v.translationX + dp(160f) * (if (i % 2 == 0) 1 else -1), 41_000L + i * 13_000L)
            drift("translationY", v.translationY, v.translationY - dp(110f) * (if (i == 1) -1 else 1), 53_000L + i * 9_000L)
            drift("scaleX", 1f, 1.25f, 47_000L + i * 7_000L)
            drift("scaleY", 1f, 1.18f, 59_000L + i * 5_000L)
        }
        entries = library
        nextColors()
        handler.postDelayed(object : Runnable {
            override fun run() {
                if (style != "colors") return
                moveStamp()
                handler.postDelayed(this, 60_000L)
            }
        }, 60_000L)
    }

    // Les couleurs du film suivant : trois teintes lues sur son fond (gauche, centre, droite), en fondu.
    private fun nextColors() {
        if (style != "colors") return
        val executor = io ?: return
        val gen = generation
        if (entries.isNotEmpty()) {
            index = (index + 1) % entries.size
            val url = entries[index].backdrop
            executor.execute {
                val bmp = load(url, 48)
                val picked = bmp?.let { b ->
                    (0 until 3).map { k ->
                        var r = 0L; var g = 0L; var bl = 0L; var n = 0L
                        val x0 = b.width * k / 3
                        val x1 = b.width * (k + 1) / 3
                        for (x in x0 until x1) for (y in 0 until b.height) {
                            val c = b.getPixel(x, y)
                            r += Color.red(c); g += Color.green(c); bl += Color.blue(c); n++
                        }
                        if (n == 0L) Color.rgb(40, 30, 80) else {
                            // Plus vives et un peu assombries : des lueurs, pas un aplat terne.
                            val hsv = FloatArray(3)
                            Color.RGBToHSV((r / n).toInt(), (g / n).toInt(), (bl / n).toInt(), hsv)
                            hsv[1] = (hsv[1] * 1.35f).coerceAtMost(0.9f)
                            hsv[2] = (hsv[2] * 0.9f).coerceIn(0.25f, 0.7f)
                            Color.HSVToColor(hsv)
                        }
                    }
                }
                handler.post { if (gen == generation && picked != null) fadeColors(picked) }
            }
        }
        handler.postDelayed({ nextColors() }, slideMs)
    }

    private fun fadeColors(to: List<Int>) {
        val from = blobColors.copyOf()
        android.animation.ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 4_000L
            addUpdateListener { a ->
                val k = a.animatedValue as Float
                blobs.forEachIndexed { i, v ->
                    val c = android.animation.ArgbEvaluator().evaluate(k, from[i], to[i]) as Int
                    blobColors[i] = c
                    (v.background as? GradientDrawable)?.colors = intArrayOf(c, Color.TRANSPARENT)
                }
            }
            start()
        }
    }

    // L'heure change de coin (OLED : rien ne doit rester au même endroit), avec un petit décalage en plus.
    // Jamais en bas à gauche : c'est la place du logo du film.
    private fun placeStamp(corner: Int) {
        val g = CORNERS[corner % CORNERS.size]
        val start = (g and Gravity.HORIZONTAL_GRAVITY_MASK) == Gravity.START
        val jitterX = dp((0..24).random().toFloat())
        val jitterY = dp((0..18).random().toFloat())
        val lp = FrameLayout.LayoutParams(-2, -2, g).apply {
            val side = dp(44f) + jitterX
            val edge = dp(28f) + jitterY
            if (start) leftMargin = side else rightMargin = side
            if ((g and Gravity.VERTICAL_GRAVITY_MASK) == Gravity.TOP) topMargin = edge else bottomMargin = edge
        }
        stamp.layoutParams = lp
        val align = if (start) Gravity.START else Gravity.END
        stamp.gravity = align
        clock.gravity = align
        dateLabel.gravity = align
    }

    private fun moveStamp() {
        stamp.animate().alpha(0f).setDuration(700).withEndAction {
            stampCorner = (stampCorner + 1 + (0 until CORNERS.size - 1).random()) % CORNERS.size
            placeStamp(stampCorner)
            stamp.animate().alpha(1f).setDuration(900).start()
        }.start()
    }

    private fun httpText(url: String, headers: Map<String, String> = emptyMap()): String {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 6000
            readTimeout = 10000
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36")
            headers.forEach { (k, v) -> setRequestProperty(k, v) }
        }
        try {
            if (conn.responseCode != 200) error("HTTP ${conn.responseCode}")
            return conn.inputStream.bufferedReader().use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    // Les fonds Unsplash préparés par l'appli (home.json, par kaona-api : la clé reste sur le lecteur réseau).
    private fun kaonaUnsplash(theme: String): List<Entry> {
        val obj = try { JSONObject(File(filesDir, KaonaHome.HOME_FILE).readText()) } catch (_: Exception) { return emptyList() }
        val arr = obj.optJSONObject("wallpapers")?.optJSONArray(theme) ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val u = o.optString("url")
            if (!u.startsWith("https://images.unsplash.com/")) return@mapNotNull null
            val who = o.optString("author")
            Entry("", "", 0, u, "", if (who.isNotEmpty()) "Photo : $who, Unsplash" else "Unsplash")
        }
    }

    // Les photos du jour de Bing (les 16 dernières), en 4K, sans compte.
    private fun dailyPhotos(): List<Entry> {
        val mkt = if (locale == Locale.UK) "en-GB" else "fr-FR"
        val out = mutableListOf<Entry>()
        for (idx in listOf(0, 8)) {
            val arr = JSONObject(httpText("https://www.bing.com/HPImageArchive.aspx?format=js&idx=$idx&n=8&mkt=$mkt")).optJSONArray("images") ?: continue
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val base = o.optString("urlbase")
                if (base.isEmpty()) continue
                val caption = o.optString("title").ifEmpty { o.optString("copyright").substringBefore(" (") }
                out.add(Entry("", "", 0, "https://www.bing.com${base}_UHD.jpg", "", caption))
            }
        }
        return out.distinctBy { it.backdrop }
    }

    // Unsplash : 30 photos au hasard sur le thème choisi, avec la clé d'accès (gardée sur la box).
    private fun unsplashPhotos(): List<Entry> {
        if (unsplashKey.isEmpty()) return emptyList()
        val q = java.net.URLEncoder.encode(unsplashQuery.ifEmpty { "landscape" }, "UTF-8")
        val arr = JSONArray(
            httpText(
                "https://api.unsplash.com/photos/random?count=30&orientation=landscape&query=$q",
                mapOf("Authorization" to "Client-ID $unsplashKey", "Accept-Version" to "v1")
            )
        )
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val raw = o.optJSONObject("urls")?.optString("raw").orEmpty()
            if (!raw.startsWith("http")) return@mapNotNull null
            val who = o.optJSONObject("user")?.optString("name").orEmpty()
            Entry("", "", 0, "$raw&w=3840&q=85&fm=jpg&fit=max", "", if (who.isNotEmpty()) "Photo : $who, Unsplash" else "Unsplash")
        }
    }

    // Un album Google Photos partagé par lien : la page publique liste ses photos (lh3.googleusercontent).
    private fun albumPhotos(): List<Entry> {
        if (!album.startsWith("https://")) return emptyList()
        val html = httpText(album)
        return Regex("https://lh3\\.googleusercontent\\.com/pw/[A-Za-z0-9_-]{40,}")
            .findAll(html)
            .map { it.value }
            .distinct()
            .take(300)
            .map { Entry("", "", 0, "$it=w3840-h2160", "") }
            .toList()
    }

    fun stop() {
        generation++
        handler.removeCallbacksAndMessages(null)
        io?.shutdownNow()
        io = null
    }

    fun onKey(event: KeyEvent): Boolean {
        if (event.action != KeyEvent.ACTION_DOWN) return true
        val ok = event.keyCode == KeyEvent.KEYCODE_DPAD_CENTER ||
            event.keyCode == KeyEvent.KEYCODE_ENTER ||
            event.keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER
        val route = current?.route
        if (ok && !route.isNullOrEmpty()) {
            try {
                startActivity(
                    Intent(this, MainActivity::class.java)
                        .putExtra(MainActivity.EXTRA_ROUTE, route)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                )
            } catch (_: Exception) {}
        }
        close()
        return true
    }

    // screensaver.json : { lang, items: [...] } (ou, d'une version d'avant, la liste seule).
    private fun readEntries(): List<Entry> = try {
        val text = File(filesDir, SCREENSAVER_FILE).readText().trim()
        val arr = if (text.startsWith("{")) {
            val obj = JSONObject(text)
            locale = if (obj.optString("lang").startsWith("en")) Locale.UK else Locale.FRANCE
            source = obj.optString("source").ifEmpty { "library" }
            style = obj.optString("style").takeIf { it == "clock" || it == "colors" } ?: "slides"
            album = obj.optString("album")
            unsplashKey = obj.optString("unsplashKey")
            unsplashQuery = obj.optString("unsplashQuery")
            obj.optJSONArray("items") ?: JSONArray()
        } else {
            JSONArray(text)
        }
        (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val backdrop = o.optString("backdrop")
            if (!backdrop.startsWith("http")) return@mapNotNull null
            Entry(o.optString("route"), o.optString("title"), o.optInt("year"), backdrop, o.optString("logo"))
        }
    } catch (_: Exception) {
        emptyList()
    }

    private fun tickClock() {
        val now = Date()
        clock.text = SimpleDateFormat("HH:mm", locale).format(now)
        // « Vendredi 7 novembre » (ou « Friday 7 November ») : la langue choisie dans Kaona.
        val day = SimpleDateFormat("EEEE d MMMM", locale).format(now)
        dateLabel.text = day.replaceFirstChar { it.titlecase(locale) }
        handler.postDelayed({ tickClock() }, 15_000L)
    }

    // Charge le fond suivant (et son logo), puis l'affiche en fondu. Une image introuvable : on passe.
    private fun showNext(attempt: Int) {
        if (entries.isEmpty() || attempt > 6) {
            handler.postDelayed({ showNext(0) }, slideMs)
            return
        }
        index = (index + 1) % entries.size
        val entry = entries[index]
        val gen = generation
        val executor = io ?: return
        // L'écran de veille s'affiche à la définition réelle de l'écran (3840 px sur la box en 4K).
        val width = resources.displayMetrics.widthPixels.coerceAtLeast(1920)
        try {
            executor.execute {
                val photo = load(entry.backdrop, width)
                val mark = if (entry.logo.startsWith("http")) load(entry.logo, dp(420f)) else null
                handler.post {
                    if (gen != generation) return@post
                    if (photo == null) showNext(attempt + 1) else present(entry, photo, mark)
                }
            }
        } catch (_: Exception) {}
    }

    private fun present(entry: Entry, photo: Bitmap, mark: Bitmap?) {
        current = entry
        // L'image du dessous devient celle du dessus : fondu vers la nouvelle, lent zoom (effet Ken Burns).
        val incoming = back
        back = front
        front = incoming
        front.bringToFront()
        // Le voile, le logo, le titre et l'heure restent au-dessus des photos.
        overlays.forEach { it.bringToFront() }
        front.setImageBitmap(photo)
        front.scaleX = 1f
        front.scaleY = 1f
        front.alpha = 0f
        front.animate().alpha(1f).setDuration(fadeMs).start()
        front.animate().scaleX(1.04f).scaleY(1.04f).setDuration(slideMs + fadeMs).start()

        logo.animate().alpha(0f).setDuration(400).withEndAction {
            if (mark != null) {
                logo.setImageBitmap(mark)
                title.alpha = 0f
                logo.animate().alpha(1f).setDuration(fadeMs).start()
            } else if (entry.credit.isNotEmpty() || entry.title.isEmpty()) {
                // Une photo : sa légende en petit, discrète (rien pour un album personnel).
                logo.setImageDrawable(null)
                title.text = entry.credit
                title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                title.animate().alpha(if (entry.credit.isEmpty()) 0f else 0.8f).setDuration(fadeMs).start()
            } else {
                logo.setImageDrawable(null)
                title.text = if (entry.year > 0) "${entry.title}  ·  ${entry.year}" else entry.title
                title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 30f)
                title.animate().alpha(1f).setDuration(fadeMs).start()
            }
        }.start()
        if (mark != null) title.animate().alpha(0f).setDuration(400).start()

        // Toutes les trois images (une minute), l'heure part dans un autre coin.
        slidesShown++
        if (slidesShown % 3 == 0) moveStamp()

        handler.postDelayed({ showNext(0) }, slideMs)
    }

    private fun load(url: String, maxWidth: Int): Bitmap? = try {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 6000
            readTimeout = 10000
        }
        try {
            if (conn.responseCode != 200) null
            else {
                val bytes = conn.inputStream.use { it.readBytes() }
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                var sample = 1
                while (bounds.outWidth / (sample * 2) >= maxWidth) sample *= 2
                val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
                // Réduction finale filtrée à la taille d'affichage : plus net que la réduction de l'ImageView.
                if (decoded != null && decoded.width > maxWidth * 1.05f) {
                    val h = (decoded.height.toLong() * maxWidth / decoded.width).toInt()
                    Bitmap.createScaledBitmap(decoded, maxWidth, h, true).also { if (it !== decoded) decoded.recycle() }
                } else decoded
            }
        } finally {
            conn.disconnect()
        }
    } catch (_: Exception) {
        null
    }

    companion object {
        const val SCREENSAVER_FILE = "screensaver.json"
        private val CORNERS = listOf(Gravity.TOP or Gravity.END, Gravity.TOP or Gravity.START, Gravity.BOTTOM or Gravity.END)    }
}

/** La veille de la box (Google TV la lance) : le contenu vient de ScreensaverScene. */
class KaonaDream : android.service.dreams.DreamService() {
    private var scene: ScreensaverScene? = null

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        isInteractive = true
        isFullscreen = true
        isScreenBright = true
        scene = ScreensaverScene(this, { setContentView(it) }, { finish() }).also { it.attach() }
    }

    override fun onDreamingStarted() {
        super.onDreamingStarted()
        active = { finish() }
        scene?.start()
    }

    override fun onDreamingStopped() {
        active = null
        scene?.stop()
        super.onDreamingStopped()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean = scene?.onKey(event) ?: true

    companion object {
        const val SCREENSAVER_FILE = ScreensaverScene.SCREENSAVER_FILE

        // L'écran de veille en cours (celui de la box ou celui de l'Accueil Kaona) : « toujours prêt »
        // le ferme quand un film arrive (sinon le film démarrait derrière lui, invisible).
        @Volatile var active: (() -> Unit)? = null

        /** Ferme l'écran de veille en cours. Rend vrai s'il y en avait un. */
        fun closeActive(): Boolean {
            val c = active ?: return false
            try { c() } catch (_: Exception) {}
            return true
        }
    }
}
