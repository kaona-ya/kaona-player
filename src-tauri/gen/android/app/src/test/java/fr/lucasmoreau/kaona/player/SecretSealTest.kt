package fr.lucasmoreau.kaona.player

import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/** What is written of a secret, and when it opens (SecretSeal.kt). */
class SecretSealTest {
  private val name = "kaona-session-token"
  private fun newKey(): SecretKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
  private val key = newKey()
  private val seal = SecretSeal { key }

  @Test
  fun aSealedSecretOpensAndDoesNotShow() {
    for (value in listOf("faux-jeton-111", "{\"token\":\"é\",\"salt\":\"\"}", "x".repeat(1200))) {
      val sealed = seal.seal(name, value)
      assertFalse(sealed.contains(value))
      assertEquals(value, seal.open(name, sealed))
    }
  }

  @Test
  fun theSameSecretIsNeverSealedTheSameWay() {
    assertNotEquals(seal.seal(name, "faux"), seal.seal(name, "faux"))
  }

  @Test
  fun underAnotherNameItDoesNotOpen() {
    val sealed = seal.seal("kaona-server-music-s1-m", "faux")
    assertThrows(Exception::class.java) { seal.open("kaona-server-music-s2-m", sealed) }
  }

  @Test
  fun aChangedTextDoesNotOpen() {
    val sealed = seal.seal(name, "faux-jeton")
    val at = sealed.length / 2
    val other = if (sealed[at] == 'A') 'B' else 'A'
    for (bad in listOf(sealed.replaceRange(at, at + 1, other.toString()), sealed.drop(2), "1:", "1:AAAA", "")) {
      assertThrows(Exception::class.java) { seal.open(name, bad) }
    }
  }

  @Test
  fun aLostKeyIsAnErrorAndReadingMakesNone() {
    val sealed = seal.seal(name, "faux")
    assertThrows(Exception::class.java) { SecretSeal { newKey() }.open(name, sealed) }
    val asked = mutableListOf<Boolean>()
    val none = SecretSeal { make -> asked.add(make); null }
    assertThrows(Exception::class.java) { none.open(name, sealed) }
    assertEquals(listOf(false), asked)
  }
}
