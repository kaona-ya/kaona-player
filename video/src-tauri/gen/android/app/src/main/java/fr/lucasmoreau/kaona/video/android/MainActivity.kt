package fr.lucasmoreau.kaona.video.android

import android.app.PictureInPictureParams
import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.util.Rational
import android.view.InputDevice
import android.view.KeyEvent
import android.view.View
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
    companion object {
        // Une page de Kaona à ouvrir (« #/item/… »), envoyée par l'écran de veille (KaonaDream.kt).
        const val EXTRA_ROUTE = "kaona_route"
        // Le service « toujours prêt » a reçu un film à lire (KaonaRemoteService).
        const val EXTRA_REMOTE = "kaona_remote"
    }

    private var attachedWebView: WebView? = null
    private var isTvDevice: Boolean = false

    private fun detectTvDevice(): Boolean {
        if (packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK) ||
            packageManager.hasSystemFeature(PackageManager.FEATURE_TELEVISION)
        ) {
            return true
        }
        val uiModeManager = getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
        if (uiModeManager?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION) {
            return true
        }
        return (resources.configuration.uiMode and Configuration.UI_MODE_TYPE_MASK) == Configuration.UI_MODE_TYPE_TELEVISION
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        isTvDevice = detectTvDevice()
        KaonaVideoPlayer.setTvMode(isTvDevice)

        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        if (isTvDevice) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        } else if (resources.configuration.smallestScreenWidthDp < 600) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        }
        super.onCreate(savedInstanceState)
        intent?.getStringExtra(EXTRA_ROUTE)?.let { KaonaVideoPlayer.openRoute(it) }
        if (isTvDevice) KaonaRemoteService.start(applicationContext)

        if (isTvDevice) {
            WindowCompat.setDecorFitsSystemWindows(window, false)
            val controller = WindowInsetsControllerCompat(window, window.decorView)
            controller.hide(WindowInsetsCompat.Type.systemBars())
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }

        val content = findViewById<View>(android.R.id.content)
        ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(0, 0, 0, ime.bottom)
            KaonaVideoPlayer.setWindowInsets(
                resources.displayMetrics.density,
                if (isTvDevice) 0 else bars.top,
                if (isTvDevice) 0 else bars.right,
                if (isTvDevice || ime.bottom > 0) 0 else bars.bottom,
                if (isTvDevice) 0 else bars.left,
                ime.bottom > 0
            )
            WindowInsetsCompat.CONSUMED
        }
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        attachedWebView = webView
        // La page doit avoir le focus d'Android : sans lui, un champ choisi à la télécommande ne reçoit
        // pas son événement focus (le clavier de Kaona ne s'ouvrait pas sur la box Xiaomi 3e génération).
        webView.isFocusable = true
        webView.isFocusableInTouchMode = true
        webView.requestFocus()
        webView.setBackgroundColor(Color.TRANSPARENT)
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webView.settings.domStorageEnabled = true
        // TV : la page peut demander une largeur plus grande que l'écran (src/app/tv.js,
        // applyTvViewport) ; la WebView la réduit pour remplir l'écran, sans effet « trop zoomé ».
        if (isTvDevice) {
            webView.settings.useWideViewPort = true
            webView.settings.loadWithOverviewMode = true
        }

        KaonaVideoPlayer.attach(this, webView)
        KaonaCast.attach(this, webView, isTvDevice)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(function(){ try { return !!(window.kaonaBack && window.kaonaBack()); } catch(e){ return false; } })()"
                ) { handled ->
                    if (handled != "true") {
                        moveTaskToBack(true)
                    }
                }
            }
        })
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        // Pendant un cast : les touches volume règlent la TV (KaonaCast.kt).
        if (!isTvDevice && KaonaCast.handleVolumeKey(event)) return true
        // Le boîtier Xiaomi fabrique une touche OK à chaque clic gauche de souris (InputReader :
        // synthesizeButtonKey). La page a déjà reçu le vrai clic : cet OK en plus pressait l'élément
        // sélectionné à la télécommande (Lecture remise en pause, « a » du clavier). On l'ignore.
        if (event.isFromSource(InputDevice.SOURCE_MOUSE) &&
            (event.keyCode == KeyEvent.KEYCODE_DPAD_CENTER ||
                event.keyCode == KeyEvent.KEYCODE_ENTER ||
                event.keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER)
        ) {
            return true
        }
        // Dans un champ de saisie ou une liste : OK y « touche » le champ (src/app/tv.js appelle tapAt),
        // ce qui ouvre le clavier à l'écran ou la liste. Gauche/droite déplacent le curseur dans un champ ;
        // haut/bas ressortent du champ par la page.
        if (isTvDevice && KaonaVideoPlayer.fieldFocus.isNotEmpty()) {
            val center = event.keyCode == KeyEvent.KEYCODE_DPAD_CENTER ||
                event.keyCode == KeyEvent.KEYCODE_ENTER ||
                event.keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER
            val side = event.keyCode == KeyEvent.KEYCODE_DPAD_LEFT || event.keyCode == KeyEvent.KEYCODE_DPAD_RIGHT
            if (center) {
                if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                    centerDownInField = true
                    attachedWebView?.evaluateJavascript(
                        "(function(){ try { return !!(window.__kaonaTvTapField && window.__kaonaTvTapField()); } catch(e){ return false; } })()",
                        null
                    )
                }
                if (event.action == KeyEvent.ACTION_UP) centerDownInField = false
                return true
            }
        }
        // OK tenu une demi-seconde : un « appui long » (LONG_SELECT), une seule fois, qui ouvre le menu
        // de la carte choisie (Favori, Vu, Lecture…) ; un appui court reste un OK, envoyé au relâchement
        // (la télécommande Xiaomi n'a pas de touche Menu).
        val isCenter = event.keyCode == KeyEvent.KEYCODE_DPAD_CENTER || event.keyCode == KeyEvent.KEYCODE_ENTER || event.keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER
        if (isTvDevice && isCenter && attachedWebView != null) {
            if (event.action == KeyEvent.ACTION_DOWN) {
                if (event.repeatCount == 0) {
                    longFired = false
                    centerDownInField = false
                    keyHandler.removeCallbacks(longSelect)
                    keyHandler.postDelayed(longSelect, 500)
                }
                return true
            }
            if (event.action == KeyEvent.ACTION_UP) {
                keyHandler.removeCallbacks(longSelect)
                // OK pressé dans une liste ou un champ : il a déjà ouvert la liste (ou le clavier), dont un
                // élément a pris la sélection. Le relâcher n'est pas un second OK : il choisissait aussitôt
                // la valeur en cours et refermait la liste (Lucas, 9 nov., « Le bouton Accueil ouvre »).
                if (!longFired && !centerDownInField) sendTvKey("SELECT")
                longFired = false
                centerDownInField = false
                return true
            }
        }
        if (isTvDevice && event.action == KeyEvent.ACTION_DOWN) {
            val keyName = when (event.keyCode) {
                KeyEvent.KEYCODE_DPAD_UP -> "UP"
                KeyEvent.KEYCODE_DPAD_DOWN -> "DOWN"
                KeyEvent.KEYCODE_DPAD_LEFT -> "LEFT"
                KeyEvent.KEYCODE_DPAD_RIGHT -> "RIGHT"
                KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> "SELECT"
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "PLAY_PAUSE"
                KeyEvent.KEYCODE_MEDIA_PLAY -> "PLAY"
                KeyEvent.KEYCODE_MEDIA_PAUSE -> "PAUSE"
                KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> "FF"
                KeyEvent.KEYCODE_MEDIA_REWIND -> "RW"
                KeyEvent.KEYCODE_MEDIA_NEXT -> "NEXT"
                KeyEvent.KEYCODE_MEDIA_PREVIOUS -> "PREV"
                else -> null
            }
            // OK maintenu : un seul clic, pas une rafale (les flèches, elles, se répètent pour défiler).
            if (keyName == "SELECT" && event.repeatCount > 0) return true
            if (keyName != null && attachedWebView != null) {
                attachedWebView?.evaluateJavascript(
                    "(function(){ try { return !!(window.__kaonaTvKey && window.__kaonaTvKey('$keyName')); } catch(e){ return false; } })()"
                ) { consumed ->
                    if (consumed != "true") {
                        // Let default WebView handling occur if JS returned false (e.g. inside text input)
                    }
                }
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private val keyHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private var longFired = false
    // OK enfoncé alors qu'un champ ou une liste avait la sélection (voir dispatchKeyEvent).
    private var centerDownInField = false
    private val longSelect = Runnable {
        longFired = true
        sendTvKey("LONG_SELECT")
    }

    private fun sendTvKey(name: String) {
        attachedWebView?.evaluateJavascript(
            "(function(){ try { return !!(window.__kaonaTvKey && window.__kaonaTvKey('$name')); } catch(e){ return false; } })()",
            null
        )
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (!isTvDevice && KaonaVideoPlayer.isPlaying() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                val params = PictureInPictureParams.Builder()
                    .setAspectRatio(Rational(16, 9))
                    .build()
                enterPictureInPictureMode(params)
            } catch (_: Exception) {}
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.getStringExtra(EXTRA_ROUTE)?.let { KaonaVideoPlayer.openRoute(it) }
        if (intent.getBooleanExtra(EXTRA_REMOTE, false) && KaonaVideoPlayer.activityVisible) KaonaVideoPlayer.flushRemote()
    }

    override fun onDestroy() {
        KaonaVideoPlayer.detachWebView(attachedWebView)
        attachedWebView = null
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        KaonaVideoPlayer.resumePendingInstall(this)
        KaonaVideoPlayer.activityVisible = true
        KaonaVideoPlayer.flushRemote()
        KaonaVideoPlayer.applyUiRefreshIfIdle(this)
        KaonaCast.resume()
        attachedWebView?.requestFocus()
    }

    override fun onPause() {
        super.onPause()
        KaonaCast.pause()
        KaonaVideoPlayer.activityVisible = false
        if (KaonaVideoPlayer.isPlaying()) {
            attachedWebView?.onResume()
        }
    }

    override fun onStop() {
        super.onStop()
        val inPip = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isInPictureInPictureMode
        if (!inPip) {
            KaonaVideoPlayer.pauseForBackground()
        }
    }
}
