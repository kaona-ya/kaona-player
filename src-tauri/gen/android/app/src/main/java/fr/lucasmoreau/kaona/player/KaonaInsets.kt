package fr.lucasmoreau.kaona.player

/**
 * The page goes under the status bar and the navigation bar, as on the
 * iPhone (the cover's colour, the moving background reach the edges). The
 * system WebView reports the camera cutout to CSS but, depending on its
 * version, not the bars, so their heights are given to the page as
 * --k-sa-top/right/bottom/left (CSS px), which the styles read before
 * env(safe-area-inset-*). The keyboard still pushes the page up (MainActivity);
 * the bottom inset is then 0, the keyboard covering the navigation bar, and
 * <html> takes is-keyboard: the tabs and the player bar hide, as the iPhone's
 * keyboard covers them.
 * Sent at each change, and when the page asks ("insets", at start).
 */
object KaonaInsets {
  private var css = ""

  fun set(density: Float, top: Int, right: Int, bottom: Int, left: Int, keyboard: Boolean) {
    fun px(v: Int) = "${Math.round(v / density)}px"
    css = "var s = document.documentElement.style;" +
      "s.setProperty('--k-sa-top', '${px(top)}'); s.setProperty('--k-sa-right', '${px(right)}');" +
      "s.setProperty('--k-sa-bottom', '${px(bottom)}'); s.setProperty('--k-sa-left', '${px(left)}');" +
      "document.documentElement.classList.toggle('is-keyboard', $keyboard);"
    send()
  }

  fun send() {
    if (css.isEmpty()) return
    val js = css
    KaonaMedia.webView?.let { web -> web.post { web.evaluateJavascript(js, null) } }
  }
}
