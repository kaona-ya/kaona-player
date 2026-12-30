package fr.lucasmoreau.kaona.player

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * What the app keeps sealed on Android (src-tauri/src/secret_store.rs): the Kaolu Account tokens and the servers'. The
 * key is made in the Android Keystore and never leaves it; the sealed texts are in preferences of their own. Read
 * with the phone locked too: the app plays and starts there.
 *
 * One call at a time, off the main thread (KaonaPlugin). Nothing here is written to the journal.
 */
class SecretVault(context: Context) {
  private val prefs = context.applicationContext.getSharedPreferences("kaona_vault", Context.MODE_PRIVATE)
  private val seal = SecretSeal(::key)

  /** Whether a text sealed now opens again. */
  fun available(): Boolean = try {
    seal.open(PROBE, seal.seal(PROBE, "ok")) == "ok"
  } catch (_: Throwable) {
    false
  }

  /** Null: no such entry. It throws when there is one that does not open. */
  fun get(name: String): String? = prefs.getString(checked(name), null)?.let { seal.open(name, it) }

  fun set(name: String, value: String) {
    val sealed = seal.seal(checked(name), value)
    check(prefs.edit().putString(name, sealed).commit()) { "écriture impossible" }
  }

  fun delete(name: String) {
    if (!prefs.contains(checked(name))) return
    check(prefs.edit().remove(name).commit()) { "effacement impossible" }
  }

  // The names are made and checked in Rust (check_name, server_entry); here, their shape.
  private fun checked(name: String): String {
    require(NAME.matches(name)) { "entrée inconnue" }
    return name
  }

  private fun key(make: Boolean): SecretKey? {
    val store = KeyStore.getInstance(STORE).apply { load(null) }
    (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
    // An alias whose key does not come out is not an absent key: making one would replace it.
    check(!store.containsAlias(ALIAS)) { "clé du coffre illisible" }
    if (!make) return null
    val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .build()
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE).apply { init(spec) }.generateKey()
  }

  private companion object {
    const val STORE = "AndroidKeyStore"
    const val ALIAS = "kaona-vault"
    const val PROBE = "kaona-keychain-probe"
    val NAME = Regex("kaona-[A-Za-z0-9_-]{1,120}")
  }
}
