package fr.lucasmoreau.kaona.player

import android.app.LocaleManager
import android.content.ComponentCallbacks
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.os.LocaleList

/**
 * Kaona's language in Android's settings (Settings › Apps › Kaona Music ›
 * Language, Android 13+), kept in step with Réglages › Langue (android-locale.js).
 * The languages offered are res/xml/locales_config.xml. "" is the system's
 * language, which the page calls « Automatique ».
 * Answered to the page: window.__kaonaLocale(tag, system), `system` being the
 * phone's own language: the web view's navigator.language keeps the app's
 * language until the page reloads, so « Automatique » could not see it.
 */
object KaonaLocale {
  private const val PREFS = "kaona_locale"
  private var watched = false

  /**
   * What Android already shows (the notification and its channel, the widgets, the tiles, Android Auto's lists) keeps
   * the words it was drawn with: drawn again when the language changes, here or while Kaolu was closed.
   */
  fun watch(context: Context) {
    val app = context.applicationContext
    if (!watched) {
      watched = true
      app.registerComponentCallbacks(object : ComponentCallbacks {
        override fun onConfigurationChanged(config: Configuration) = follow(app)
        @Deprecated("Deprecated in Java")
        override fun onLowMemory() {}
      })
    }
    follow(app)
  }

  private fun follow(app: Context) {
    val now = app.resources.configuration.locales.get(0)?.toLanguageTag().orEmpty()
    val kept = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    if (kept.getString("shown", "") == now) return
    kept.edit().putString("shown", now).apply()
    PlaybackService.nameChannel(app)
    KaonaGrid.refreshAll(app)
    if (KaonaMedia.title.isEmpty()) KaonaWidget.refresh(app) else KaonaMedia.publish(app)
    KaonaMedia.onTreeChanged?.invoke()
  }

  private fun manager(context: Context): LocaleManager? =
    if (Build.VERSION.SDK_INT >= 33) context.getSystemService(LocaleManager::class.java) else null

  fun report(context: Context) {
    val m = manager(context) ?: return
    val tag = m.applicationLocales.get(0)?.language.orEmpty()
    val system = m.systemLocales.get(0)?.toLanguageTag().orEmpty()
    KaonaMedia.webView?.evaluateJavascript("window.__kaonaLocale && window.__kaonaLocale(${org.json.JSONObject.quote(tag)}, ${org.json.JSONObject.quote(system)})", null)
  }

  fun set(context: Context, tag: String) {
    val m = manager(context) ?: return
    val now = m.applicationLocales.get(0)?.language.orEmpty()
    if (now == tag) return
    m.applicationLocales = if (tag.isEmpty()) LocaleList.getEmptyLocaleList() else LocaleList.forLanguageTags(tag)
  }
}
