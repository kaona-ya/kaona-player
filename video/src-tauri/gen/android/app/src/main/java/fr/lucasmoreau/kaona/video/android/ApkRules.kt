package fr.lucasmoreau.kaona.video.android

/**
 * Whether a downloaded update may go to Android's installer
 * (KaonaVideoPlayer.downloadAndInstallUpdate), as Kaolu Player's own ApkRules,
 * without Android: tested on the JVM (ApkRulesTest.kt).
 *
 * Android only keeps the same signer and refuses a downgrade for the SAME package:
 * an APK under another package name would install as a new app after a single
 * confirmation. So Kaona checks it first: the same package, a newer versionCode,
 * the same set of certificates (SHA-256), and refuses when the certificates cannot
 * be read (never "let Android decide").
 */
object ApkRules {
  fun refusal(
    appPackage: String,
    incomingPackage: String?,
    installedVersion: Long,
    incomingVersion: Long,
    installedCerts: Set<String>,
    incomingCerts: Set<String>,
  ): String? = when {
    incomingPackage == null -> "fichier de mise à jour illisible, rien n'est installé"
    incomingPackage != appPackage -> "ce n'est pas Kaona Vidéo, rien n'est installé"
    incomingVersion <= installedVersion -> "cette version n'est pas plus récente que celle installée"
    incomingCerts.isEmpty() || installedCerts.isEmpty() -> "certificats illisibles, rien n'est installé"
    incomingCerts != installedCerts -> "signé par une autre clé que Kaona Vidéo, rien n'est installé"
    else -> null
  }
}
