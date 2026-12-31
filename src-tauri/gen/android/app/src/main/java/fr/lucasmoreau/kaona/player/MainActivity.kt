package fr.lucasmoreau.kaona.player

import android.app.SearchManager
import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.provider.MediaStore
import android.graphics.Color
import android.os.Bundle
import android.view.InputDevice
import android.view.KeyEvent
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  // A Google TV (the Xiaomi box of the living room): the remote moves through
  // the page (src/app/tv.js), which is drawn 1920 px wide, as Kaona Video's.
  private var isTv = false
  // Kaona Video's native side (VideoHost): on a TV box, and on a phone only in a build made with
  // -PkaonaVideoPhone=true (lot 1 of a-lire/plan-video-android.md); otherwise none of it runs.
  private val video get() = isTv || BuildConfig.KAONA_VIDEO_PHONE
  private var web: WebView? = null

  private fun detectTv(): Boolean {
    if (packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK) ||
      packageManager.hasSystemFeature(PackageManager.FEATURE_TELEVISION)
    ) return true
    val ui = getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
    if (ui?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION) return true
    return (resources.configuration.uiMode and Configuration.UI_MODE_TYPE_MASK) == Configuration.UI_MODE_TYPE_TELEVISION
  }

  // What the page asks of the TV side (src/app/tv.js): window.KaonaTv.
  private inner class TvBridge {
    @JavascriptInterface fun isTv(): Boolean = isTv

    // « play » in the Google Play build (BuildConfig.KAONA_PLAY): the page then offers no update of its own
    // (host-tauri.js canUpdate), Play does it. "" in the APK from the site, which updates itself.
    @JavascriptInterface fun store(): String = if (BuildConfig.KAONA_PLAY) "play" else ""
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    isTv = detectTv()
    // Light icons on transparent bars: Kaona is dark whatever the system theme.
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
    )
    // Portrait on a phone, like the iPhone build; a tablet turns freely; a TV
    // stays in landscape.
    if (isTv) {
      requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    } else if (resources.configuration.smallestScreenWidthDp < 600) {
      requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    }
    super.onCreate(savedInstanceState)
    KaonaLocale.watch(this)
    // The TV: the whole screen, no bars.
    if (isTv) {
      WindowCompat.setDecorFitsSystemWindows(window, false)
      val controller = WindowInsetsControllerCompat(window, window.decorView)
      controller.hide(WindowInsetsCompat.Type.systemBars())
      controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    }
    // The page goes under the transparent bars, as on the iPhone; their
    // heights reach its styles through KaonaInsets. Only the keyboard pushes
    // it up.
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      view.setPadding(0, 0, 0, ime.bottom)
      if (isTv) KaonaInsets.set(resources.displayMetrics.density, 0, 0, 0, 0, ime.bottom > 0)
      else KaonaInsets.set(resources.displayMetrics.density, bars.top, bars.right, if (ime.bottom > 0) 0 else bars.bottom, bars.left, ime.bottom > 0)
      WindowInsetsCompat.CONSUMED
    }
    if (savedInstanceState == null) handle(intent)
    // The Video part of Kaolu Player (fr.lucasmoreau.kaona.video.android.VideoHost), from the Google TV build:
    // on a phone, ready behind the page but shown only when the page asks (feat/android-video, lot 1).
    if (video) fr.lucasmoreau.kaona.video.android.VideoHost.onCreate(this, isTv)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    web = webView
    webView.addJavascriptInterface(TvBridge(), "KaonaTv")
    // Kaona Video's ExoPlayer, behind the page (KaonaAndroidVideo).
    if (video) fr.lucasmoreau.kaona.video.android.VideoHost.onWebViewCreate(this, webView)
    if (isTv) {
      // The page needs Android's focus: without it, the remote's keys and a
      // field chosen with them reach nothing (Kaona Video, Xiaomi box).
      webView.isFocusable = true
      webView.isFocusableInTouchMode = true
      webView.requestFocus()
      // The page asks for a width larger than the screen (tv.js,
      // applyTvViewport); the web view shrinks it to fill the screen.
      webView.settings.useWideViewPort = true
      webView.settings.loadWithOverviewMode = true
    }
  }

  // The remote of a Google TV: arrows and OK go to the page (tv.js,
  // window.__kaonaTvKey), which moves its own highlight. Back is the plugin's
  // (KaonaPlugin, window.kaonaBack); play, pause and the others go to the
  // media session as on a phone.
  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (!isTv) return super.dispatchKeyEvent(event)
    // A film's keys on the remote (VideoHost).
    if (video) fr.lucasmoreau.kaona.video.android.VideoHost.dispatchKey(event)?.let { return it }
    val ok = event.keyCode == KeyEvent.KEYCODE_DPAD_CENTER ||
      event.keyCode == KeyEvent.KEYCODE_ENTER ||
      event.keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER
    // The Xiaomi box makes an OK of each left click of a mouse: the page had
    // the real click already, this one would press what the remote selected.
    if (ok && event.isFromSource(InputDevice.SOURCE_MOUSE)) return true
    val name = when (event.keyCode) {
      KeyEvent.KEYCODE_DPAD_UP -> "UP"
      KeyEvent.KEYCODE_DPAD_DOWN -> "DOWN"
      KeyEvent.KEYCODE_DPAD_LEFT -> "LEFT"
      KeyEvent.KEYCODE_DPAD_RIGHT -> "RIGHT"
      else -> if (ok) "SELECT" else null
    } ?: return super.dispatchKeyEvent(event)
    val view = web ?: return super.dispatchKeyEvent(event)
    if (event.action != KeyEvent.ACTION_DOWN) return true
    // OK held: one press, not a burst (arrows repeat, to scroll).
    if (name == "SELECT" && event.repeatCount > 0) return true
    view.evaluateJavascript(
      "(function(){ try { return !!(window.__kaonaTvKey && window.__kaonaTvKey('$name')); } catch(e){ return false; } })()",
      null
    )
    return true
  }

  override fun onResume() {
    super.onResume()
    if (isTv) web?.requestFocus()
    if (video) fr.lucasmoreau.kaona.video.android.VideoHost.onResume(this)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    handle(intent)
    if (video) fr.lucasmoreau.kaona.video.android.VideoHost.onNewIntent(intent)
  }

  // What launched the app, beyond opening it:
  // - « Ok Google, mets … sur Kaolu Player » (MEDIA_PLAY_FROM_SEARCH), as Siri
  //   on the iPhone: window.kaona.playQuery, the favourites when nothing is said;
  // - the shortcuts of the icon (res/xml/shortcuts.xml) and of the widget.
  private fun handle(intent: Intent?) {
    when (intent?.action) {
      MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH -> {
        val q = intent.getStringExtra(SearchManager.QUERY)?.trim().orEmpty()
        KaonaMedia.page(this, if (q.isEmpty()) "k.playItem('liked', '')" else "k.playQuery(${org.json.JSONObject.quote(q)})")
      }
      ACTION_LIKED -> KaonaMedia.page(this, "k.playItem('liked', '')")
      ACTION_RESUME -> KaonaMedia.page(this, "p.toggle()", onlyIfPaused = true)
      ACTION_SEARCH -> KaonaMedia.run("location.hash = '#/search'")
      ACTION_PLAY_ITEM -> {
        val kind = intent.getStringExtra("kind").orEmpty()
        val id = intent.getStringExtra("id").orEmpty()
        if (kind.isEmpty()) return
        KaonaMedia.page(this, "k.playItem(${org.json.JSONObject.quote(kind)}, ${org.json.JSONObject.quote(id)})")
      }
      // A link to listen together (kaoluplayer://ensemble/<room>#<token> or an older scheme, together.js).
      Intent.ACTION_VIEW -> {
        val url = intent.dataString.orEmpty()
        if (LINK_SCHEMES.none { url.startsWith("$it://ensemble/") }) return
        KaonaMedia.page(this, "k.joinTogether && k.joinTogether(${org.json.JSONObject.quote(url)})")
      }
      // « Partager › Kaolu Player » from Spotify, YouTube, Deezer… (share.js):
      // the song is looked for on Lucas's own servers.
      Intent.ACTION_SEND -> {
        val text = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
        val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty()
        if (text.isEmpty() && subject.isEmpty()) return
        val shared = org.json.JSONObject().put("url", "").put("text", listOf(subject, text).filter { it.isNotEmpty() }.joinToString(" "))
        KaonaMedia.page(this, "k.share && k.share($shared)")
      }
      else -> return
    }
    // Handled once: a rotation or a return to the app must not play it again.
    intent.action = Intent.ACTION_MAIN
  }

  companion object {
    const val ACTION_LIKED = "fr.lucasmoreau.kaona.player.PLAY_LIKED"
    const val ACTION_RESUME = "fr.lucasmoreau.kaona.player.RESUME"
    const val ACTION_SEARCH = "fr.lucasmoreau.kaona.player.SEARCH"
    const val ACTION_PLAY_ITEM = "fr.lucasmoreau.kaona.player.PLAY_ITEM"
    // A page of the Video to open, and a film sent by « toujours prêt » (Kaona Video's MainActivity).
    const val EXTRA_ROUTE = "kaona_route"
    const val EXTRA_REMOTE = "kaona_remote"
    // The links to listen together: the app's scheme, then the older ones (AndroidManifest.xml declares them).
    private val LINK_SCHEMES = listOf("kaoluplayer", "kaoplayer", "kaona")
  }

  override fun onPause() {
    super.onPause()
    // WryActivity pauses the web view when the app leaves the screen; music
    // goes on behind it (PlaybackService), so the page keeps running.
    if (KaonaMedia.playing) KaonaMedia.webView?.onResume()
    if (video) fr.lucasmoreau.kaona.video.android.VideoHost.onPause()
  }

  override fun onStop() {
    super.onStop()
    if (video) fr.lucasmoreau.kaona.video.android.VideoHost.onStop()
  }

  override fun onDestroy() {
    if (isFinishing) KaonaMedia.release(this)
    if (video) fr.lucasmoreau.kaona.video.android.VideoHost.onDestroy()
    super.onDestroy()
  }
}
