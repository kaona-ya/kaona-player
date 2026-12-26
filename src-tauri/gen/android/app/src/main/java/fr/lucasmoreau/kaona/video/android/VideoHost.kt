package fr.lucasmoreau.kaona.video.android

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Handler
import android.os.Looper
import android.view.InputDevice
import android.view.KeyEvent
import android.webkit.WebView

// Kaona Player sur Google TV (docs/KAONA-PLAYER-TV.md, étape TV2) : le natif de Kaona Video (lecteur ExoPlayer,
// Accueil Kaona, veille, LG, « toujours prêt ») dans l'appli de Kaona Music. Il n'y a qu'une activité, celle de
// Kaona Music (fr.lucasmoreau.kaona.player.MainActivity) : elle appelle ces crochets aux mêmes moments que la
// MainActivity de Kaona Video, et le reste du natif vidéo la voit sous son nom habituel (MainActivityLink.kt).
object VideoHost {
    private var isTv = false
    private var web: WebView? = null
    private val keys = Handler(Looper.getMainLooper())
    private var longFired = false
    private var centerDownInField = false
    private val longSelect = Runnable {
        longFired = true
        send("LONG_SELECT")
    }

    fun onCreate(activity: Activity, tv: Boolean) {
        isTv = tv
        // Pendant un film, la page est transparente : autour de l'image (bandes d'un film en 2,39:1), on voit le fond
        // de la fenêtre, celui du thème de Kaona Music (#0b0c10, gris sur l'OLED). Noir, comme dans Kaona Video.
        activity.window.setBackgroundDrawable(ColorDrawable(Color.BLACK))
        KaonaVideoPlayer.setTvMode(tv)
        activity.intent?.getStringExtra(MainActivity.EXTRA_ROUTE)?.let { KaonaVideoPlayer.openRoute(it) }
        if (tv) KaonaRemoteService.start(activity.applicationContext)
    }

    fun onWebViewCreate(activity: Activity, webView: WebView) {
        web = webView
        // Le lecteur natif se dessine derrière la page : elle doit être transparente.
        webView.setBackgroundColor(Color.TRANSPARENT)
        // wry (main_pipe.rs) appelle ce crochet PUIS pose la couleur de fond de tauri.conf.json, celle de Kaona Music
        // (#0b0c10, sans "transparent") : le WebView redevenait opaque et cachait le film (écran gris, Lucas, 13 nov.).
        // Kaona Video n'avait pas ce souci (transparent dans sa config). On repasse donc en transparent juste après.
        webView.post { webView.setBackgroundColor(Color.TRANSPARENT) }
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webView.settings.domStorageEnabled = true
        KaonaVideoPlayer.attach(activity, webView)
    }

    // La télécommande, comme dans Kaona Video : OK envoyé au relâchement, OK tenu une demi-seconde = LONG_SELECT,
    // OK dans un champ ou une liste = le toucher (clavier, liste), les flèches et OK vers window.__kaonaTvKey.
    // Rend null quand la touche n'est pas pour lui (la MainActivity de Kaona Music fait le reste).
    fun dispatchKey(event: KeyEvent): Boolean? {
        if (!isTv) return null
        val view = web ?: return null
        val isCenter = event.keyCode == KeyEvent.KEYCODE_DPAD_CENTER ||
            event.keyCode == KeyEvent.KEYCODE_ENTER ||
            event.keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER
        if (isCenter && event.isFromSource(InputDevice.SOURCE_MOUSE)) return true
        if (isCenter && KaonaVideoPlayer.fieldFocus.isNotEmpty()) {
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                centerDownInField = true
                view.evaluateJavascript(
                    "(function(){ try { return !!(window.__kaonaTvTapField && window.__kaonaTvTapField()); } catch(e){ return false; } })()",
                    null
                )
            }
            if (event.action == KeyEvent.ACTION_UP) centerDownInField = false
            return true
        }
        if (isCenter) {
            if (event.action == KeyEvent.ACTION_DOWN) {
                if (event.repeatCount == 0) {
                    longFired = false
                    centerDownInField = false
                    keys.removeCallbacks(longSelect)
                    keys.postDelayed(longSelect, 500)
                }
                return true
            }
            if (event.action == KeyEvent.ACTION_UP) {
                keys.removeCallbacks(longSelect)
                if (!longFired && !centerDownInField) send("SELECT")
                longFired = false
                centerDownInField = false
                return true
            }
        }
        if (event.action == KeyEvent.ACTION_DOWN) {
            val name = when (event.keyCode) {
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "PLAY_PAUSE"
                KeyEvent.KEYCODE_MEDIA_PLAY -> "PLAY"
                KeyEvent.KEYCODE_MEDIA_PAUSE -> "PAUSE"
                KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> "FF"
                KeyEvent.KEYCODE_MEDIA_REWIND -> "RW"
                KeyEvent.KEYCODE_MEDIA_NEXT -> "NEXT"
                KeyEvent.KEYCODE_MEDIA_PREVIOUS -> "PREV"
                else -> null
            }
            // Les touches de lecture : au lecteur vidéo seulement quand un film est ouvert ; sinon, la musique.
            if (name != null && KaonaVideoPlayer.isPlaying()) {
                send(name)
                return true
            }
        }
        return null
    }

    private fun send(name: String) {
        web?.evaluateJavascript(
            "(function(){ try { return !!(window.__kaonaTvKey && window.__kaonaTvKey('$name')); } catch(e){ return false; } })()",
            null
        )
    }

    fun onNewIntent(intent: Intent) {
        intent.getStringExtra(MainActivity.EXTRA_ROUTE)?.let { KaonaVideoPlayer.openRoute(it) }
        if (intent.getBooleanExtra(MainActivity.EXTRA_REMOTE, false) && KaonaVideoPlayer.activityVisible) KaonaVideoPlayer.flushRemote()
    }

    fun onResume(activity: Activity) {
        KaonaVideoPlayer.resumePendingInstall(activity)
        KaonaVideoPlayer.activityVisible = true
        KaonaVideoPlayer.flushRemote()
        KaonaVideoPlayer.applyUiRefreshIfIdle(activity)
    }

    fun onPause() {
        KaonaVideoPlayer.activityVisible = false
        if (KaonaVideoPlayer.isPlaying()) web?.onResume()
    }

    fun onStop() {
        KaonaVideoPlayer.pauseForBackground()
    }

    fun onDestroy() {
        KaonaVideoPlayer.detachWebView(web)
        web = null
    }
}
