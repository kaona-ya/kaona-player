package fr.lucasmoreau.kaona.video.android

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import java.io.File
import java.security.MessageDigest

/** What Android says of an update APK and of the installed app, judged by ApkRules. */
object ApkCheck {
  /** Why this APK is refused, or null when it may go to the installer. */
  fun refusal(context: Context, apk: File): String? = try {
    val pm = context.packageManager
    val incoming = archive(pm, apk, signing = true)
    val installed = installed(pm, context.packageName)
    var incomingCerts = incoming?.let { certs(it) }.orEmpty()
    // Some Android versions only give an archive's certificates by the older flag.
    if (incomingCerts.isEmpty()) incomingCerts = archive(pm, apk, signing = false)?.let { certs(it) }.orEmpty()
    ApkRules.refusal(
      context.packageName,
      incoming?.packageName,
      versionOf(installed),
      incoming?.let { versionOf(it) } ?: Long.MIN_VALUE,
      certs(installed),
      incomingCerts,
    )
  } catch (t: Throwable) {
    "contrôle impossible (${t.message ?: "erreur"}), rien n'est installé"
  }

  @Suppress("DEPRECATION")
  private fun archive(pm: PackageManager, apk: File, signing: Boolean): PackageInfo? {
    val flags = if (signing && Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    return pm.getPackageArchiveInfo(apk.path, flags)
  }

  @Suppress("DEPRECATION")
  private fun installed(pm: PackageManager, name: String): PackageInfo {
    val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    return pm.getPackageInfo(name, flags)
  }

  @Suppress("DEPRECATION")
  private fun versionOf(p: PackageInfo): Long = if (Build.VERSION.SDK_INT >= 28) p.longVersionCode else p.versionCode.toLong()

  @Suppress("DEPRECATION")
  private fun certs(p: PackageInfo): Set<String> {
    val sigs = (if (Build.VERSION.SDK_INT >= 28) p.signingInfo?.apkContentsSigners else null) ?: p.signatures
    return sigs.orEmpty().map { s ->
      MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }
    }.toSet()
  }
}
