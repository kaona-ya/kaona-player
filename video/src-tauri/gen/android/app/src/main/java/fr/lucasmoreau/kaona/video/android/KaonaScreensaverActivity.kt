package fr.lucasmoreau.kaona.video.android

import android.app.Activity
import android.os.Bundle
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager

/**
 * L'écran de veille lancé par l'Accueil Kaona après quelques minutes sans toucher à rien (réglage
 * « Écran de veille après »), et par « Essayer l'écran de veille ». Le même contenu que la veille de la
 * box (ScreensaverScene) : OK ouvre le film affiché, toute autre touche revient à l'accueil.
 */
class KaonaScreensaverActivity : Activity() {
    private var scene: ScreensaverScene? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN or WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        try {
            window.insetsController?.let {
                it.hide(WindowInsets.Type.systemBars())
                it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } catch (_: Exception) {}
        scene = ScreensaverScene(this, { setContentView(it) }, { finish() }).also { it.attach() }
    }

    override fun onStart() {
        super.onStart()
        KaonaDream.active = { runOnUiThread { finish() } }
        UiRefresh.apply(this)
        scene?.start()
    }

    override fun onStop() {
        KaonaDream.active = null
        scene?.stop()
        super.onStop()
        // Quitté (une autre appli, la box en veille) : il ne reste pas derrière l'accueil.
        if (!isFinishing) finish()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean = scene?.onKey(event) ?: true

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        if (ev.action == MotionEvent.ACTION_DOWN) finish()
        return true
    }

    override fun dispatchGenericMotionEvent(ev: MotionEvent): Boolean {
        finish()
        return true
    }
}
