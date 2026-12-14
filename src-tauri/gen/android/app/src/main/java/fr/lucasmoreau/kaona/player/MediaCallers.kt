package fr.lucasmoreau.kaona.player

/**
 * Who may browse Kaona's lists through KaonaBrowserService: the service is exported
 * (Android Auto must bind to it), so it chooses who may list the playlists, albums and artists and take the
 * media session's token to drive the playback, as androidx.media's PackageValidator does:
 *
 *   - Kaona itself, and the system (uid 1000);
 *   - an app that holds MEDIA_CONTENT_CONTROL (a signature|privileged permission: the system's media controls);
 *   - the known media clients (Android Auto, Wear OS, the Assistant, the system UI, Bluetooth), only when the
 *     installed package of that name is a system app (preinstalled: a store app cannot take the name of one).
 *
 * The package must be the caller's (its uid owns it). Anyone else gets no root: the connection is refused.
 * Android Auto installed from the Play Store as an ordinary app (old phones, before Android 10) is refused too:
 * allowing it would need its signing certificate pinned here.
 */
object MediaCallers {
  const val SYSTEM_UID = 1000

  val KNOWN = setOf(
    "com.google.android.projection.gearhead", // Android Auto
    "com.google.android.wearable.app", // Wear OS
    "com.google.android.googlequicksearchbox", // the Assistant
    "com.google.android.carassistant",
    "com.android.systemui", // the media controls of the notification shade
    "com.android.bluetooth", // AVRCP browsing from a car stereo
  )

  fun allowed(callerUid: Int, myUid: Int, pkg: String?, uidOwnsPackage: Boolean, isSystemApp: Boolean, hasMediaControl: Boolean): Boolean {
    if (callerUid == myUid || callerUid == SYSTEM_UID) return true
    if (pkg.isNullOrEmpty() || !uidOwnsPackage) return false
    if (hasMediaControl) return true
    return pkg in KNOWN && isSystemApp
  }
}
