package fr.lucasmoreau.kaona.player

import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * How a secret is sealed before it is written (SecretVault.kt), without Android: tested on the JVM
 * (SecretSealTest.kt). AES-256 in GCM mode, a new IV for each writing, and the entry's name bound to it: a
 * sealed text put under another name does not open.
 *
 * `key`: the key; `make` true, one is made when there is none; false, null when there is none.
 */
class SecretSeal(private val key: (make: Boolean) -> SecretKey?) {
  fun seal(name: String, value: String): String {
    val cipher = Cipher.getInstance(MODE)
    // The cipher draws the IV itself (the Keystore takes no other).
    cipher.init(Cipher.ENCRYPT_MODE, key(true) ?: error("clé du coffre absente"))
    cipher.updateAAD(name.toByteArray())
    val body = cipher.doFinal(value.toByteArray())
    check(cipher.iv.size == IV_BYTES) { "chiffrement inattendu" }
    return VERSION + Base64.getEncoder().encodeToString(cipher.iv + body)
  }

  /** It throws when the text does not open: a lost key or a changed text is never « no secret ». */
  fun open(name: String, sealed: String): String {
    require(sealed.startsWith(VERSION)) { "entrée illisible" }
    val bytes = Base64.getDecoder().decode(sealed.substring(VERSION.length))
    require(bytes.size > IV_BYTES) { "entrée illisible" }
    val cipher = Cipher.getInstance(MODE)
    cipher.init(Cipher.DECRYPT_MODE, key(false) ?: error("clé du coffre absente"), GCMParameterSpec(TAG_BITS, bytes, 0, IV_BYTES))
    cipher.updateAAD(name.toByteArray())
    return String(cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES))
  }

  private companion object {
    const val MODE = "AES/GCM/NoPadding"
    const val VERSION = "1:"
    const val IV_BYTES = 12
    const val TAG_BITS = 128
  }
}
