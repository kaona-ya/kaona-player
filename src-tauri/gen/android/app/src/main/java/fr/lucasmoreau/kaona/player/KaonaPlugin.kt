package fr.lucasmoreau.kaona.player

import android.app.Activity
import android.content.Intent
import androidx.activity.result.ActivityResult
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import android.Manifest
import android.os.Environment
import app.tauri.PermissionState
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.util.concurrent.Executors

@InvokeArg
class ApkArgs {
  var path: String = ""
}

/**
 * The app's own Android plugin, registered from Rust (src-tauri/src/android.rs).
 * `update` receives what the iPhone widget receives (the track, and the
 * lists of Android Auto) and hands it to KaonaMedia; `installApk` opens
 * Android's installer on a downloaded update; `secret…` keep the tokens sealed
 * (SecretVault).
 * It also owns the back button (see load).
 */
@TauriPlugin(
  permissions = [
    // The music stored on the phone (mediaAccess): Android 13 and later, then before.
    Permission(strings = [Manifest.permission.READ_MEDIA_AUDIO], alias = "audio"),
    Permission(strings = [Manifest.permission.READ_EXTERNAL_STORAGE], alias = "storage"),
  ]
)
class KaonaPlugin(private val activity: Activity) : Plugin(activity) {
  override fun load(webView: WebView) {
    KaonaMedia.attach(webView)
    // Google Cast (KaonaCast.kt): its context, on the main thread.
    activity.runOnUiThread { KaonaCast.init(activity) }
    // Back closes what the page has open, then goes back a screen (mobile.js,
    // window.kaonaBack). With nothing left the app goes behind instead of
    // closing, so the music plays on. Registered after Tauri's own callback
    // (its app plugin loads first), so this one is asked first.
    val owner = activity as AppCompatActivity
    owner.runOnUiThread {
      owner.onBackPressedDispatcher.addCallback(owner, object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          webView.evaluateJavascript(
            "(function () { try { return !!(window.kaonaBack && window.kaonaBack()); } catch (e) { return false; } })()"
          ) { handled -> if (handled != "true") owner.moveTaskToBack(true) }
        }
      })
    }
  }

  // What the page tells the phone (ios-bridge.js): "now" for the media
  // session and the notification, "auto" for the lists of Android Auto, "log"
  // for the journal. The iPhone's other messages (recent, catalog) are not
  // sent here.
  @Command
  fun update(invoke: Invoke) {
    val args = invoke.getArgs()
    KaonaMedia.pageReady()
    when (args.optString("type", "now")) {
      "now" -> {
        val title = args.optString("title", "")
        val artist = args.optString("artist", "")
        val cover = args.optString("cover", "")
        val playing = args.optBoolean("playing", false)
        val liked = args.optBoolean("liked", false)
        android.util.Log.i("Kaona", "en cours : $title — $artist" + if (playing) " (lecture)" else " (pause)")
        activity.runOnUiThread { KaonaMedia.update(activity, title, artist, cover, playing, liked) }
      }
      "auto" -> {
        val tree = args.toString()
        activity.runOnUiThread { KaonaMedia.setAutoTree(activity, tree) }
      }
      // The « Épinglées » widget (KaonaPinned, KaonaRecents.kt).
      "pinned" -> {
        val items = args.optJSONArray("items") ?: org.json.JSONArray()
        activity.runOnUiThread { KaonaPinned.set(activity, items) }
      }
      // The « Récents » widget (KaonaRecents.kt).
      "recent" -> {
        val items = args.optJSONArray("items") ?: org.json.JSONArray()
        activity.runOnUiThread { KaonaRecents.set(activity, items) }
      }
      // A line of the page's journal (ios-bridge.js log): adb logcat -s Kaona.
      "log" -> android.util.Log.i("Kaona", LogText.short(args.optString("text", "")))
    }
    invoke.resolve()
  }

  // The page's audio element, played by ExoPlayer (KaonaAudio, native-audio.js).
  @Command
  fun audio(invoke: Invoke) {
    val args = invoke.getArgs()
    KaonaAudio.command(activity, args.optString("cmd", ""), args)
    invoke.resolve()
  }

  // ----- The tokens, sealed (secret_store.rs, SecretVault) --------------------
  // One at a time, off the main thread: the Keystore may take its time.

  private val vault by lazy { SecretVault(activity) }
  private val vaultCalls = Executors.newSingleThreadExecutor()

  private fun onVault(invoke: Invoke, work: (name: String) -> JSObject) = vaultCalls.execute {
    try {
      invoke.resolve(work(invoke.getArgs().optString("name", "")))
    } catch (t: Throwable) {
      invoke.reject("coffre d'Android : ${t.message ?: t.javaClass.simpleName}")
    }
  }

  @Command
  fun secretAvailable(invoke: Invoke) = onVault(invoke) { JSObject().put("available", vault.available()) }

  @Command
  fun secretGet(invoke: Invoke) = onVault(invoke) { name ->
    val value = vault.get(name)
    JSObject().put("found", value != null).put("value", value ?: "")
  }

  @Command
  fun secretSet(invoke: Invoke) = onVault(invoke) { name ->
    vault.set(name, invoke.getArgs().getString("value"))
    JSObject()
  }

  @Command
  fun secretDelete(invoke: Invoke) = onVault(invoke) { name ->
    vault.delete(name)
    JSObject()
  }

  // The APK is in the app's cache (android.rs checked its hash). Android asks
  // the user to confirm, and refuses an APK not signed with this app's key.
  // ----- The music stored on the phone ----------------------------------------
  // Android's permission to read audio files, asked once (its own dialog);
  // then the scanner of the desktop (scan.rs) reads the phone's storage, which
  // the page offers as a folder (« Musique du téléphone »).

  private val audioAlias get() = if (Build.VERSION.SDK_INT >= 33) "audio" else "storage"

  @Command
  fun mediaAccess(invoke: Invoke) {
    if (getPermissionState(audioAlias) == PermissionState.GRANTED) answerMediaAccess(invoke)
    else requestPermissionForAlias(audioAlias, invoke, "mediaAccessAnswered")
  }

  @PermissionCallback
  private fun mediaAccessAnswered(invoke: Invoke) = answerMediaAccess(invoke)

  private fun answerMediaAccess(invoke: Invoke) {
    val granted = getPermissionState(audioAlias) == PermissionState.GRANTED
    invoke.resolve(JSObject().put("granted", granted).put("root", Environment.getExternalStorageDirectory().absolutePath))
  }

  @Command
  fun installApk(invoke: Invoke) {
    // The Google Play build never installs an APK itself: Play updates it.
    if (BuildConfig.KAONA_PLAY) {
      invoke.reject("mises à jour par Google Play")
      return
    }
    val file = File(invoke.parseArgs(ApkArgs::class.java).path)
    if (!file.isFile || file.parentFile?.name != "updates") {
      invoke.reject("fichier de mise à jour introuvable")
      return
    }
    // The same package, a newer version, the same signer: checked before the
    // installer, which would take another package as a new app (ApkRules).
    ApkCheck.refusal(activity, file)?.let { why ->
      file.delete()
      invoke.reject(why, "refused")
      return
    }
    // The first time: Android's screen where the user lets Kaolu Player install
    // apps; the installation goes on when they come back (installAllowed).
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
      startActivityForResult(
        invoke,
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName)),
        "installAllowed"
      )
      return
    }
    openInstaller(invoke, file)
  }

  // Back from that screen, which gives no result of its own: the right is read again.
  @ActivityCallback
  private fun installAllowed(invoke: Invoke, result: ActivityResult) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
      invoke.reject("Autorise Kaolu Player à installer des applis, puis relance la mise à jour", "permission")
      return
    }
    openInstaller(invoke, File(invoke.parseArgs(ApkArgs::class.java).path))
  }

  private fun openInstaller(invoke: Invoke, file: File) {
    val uri = FileProvider.getUriForFile(activity, activity.packageName + ".fileprovider", file)
    val intent = Intent(Intent.ACTION_VIEW)
      .setDataAndType(uri, "application/vnd.android.package-archive")
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    activity.startActivity(intent)
    invoke.resolve()
  }
}
