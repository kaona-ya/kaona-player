package fr.lucasmoreau.kaona.player

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Who may browse Kaona's lists (MediaCallers.kt). */
class MediaCallersTest {
  private val me = 10123
  private val auto = "com.google.android.projection.gearhead"

  @Test
  fun kaonaAndTheSystemGoThrough() {
    assertTrue(MediaCallers.allowed(me, me, "fr.lucasmoreau.kaona.player", true, false, false))
    assertTrue(MediaCallers.allowed(MediaCallers.SYSTEM_UID, me, "android", true, true, false))
  }

  @Test
  fun androidAutoPreinstalledGoesThrough() {
    assertTrue(MediaCallers.allowed(10200, me, auto, true, true, false))
    assertTrue(MediaCallers.allowed(10201, me, "com.android.systemui", true, true, false))
  }

  @Test
  fun aStoreAppTakingAKnownNameIsRefused() {
    assertFalse(MediaCallers.allowed(10300, me, auto, true, false, false))
  }

  @Test
  fun anyOtherAppIsRefused() {
    assertFalse(MediaCallers.allowed(10400, me, "com.example.spy", true, false, false))
    assertFalse(MediaCallers.allowed(10400, me, "com.example.spy", true, true, false))
    assertFalse(MediaCallers.allowed(10400, me, null, true, true, false))
  }

  @Test
  fun aPackageNotOwnedByTheCallerIsRefused() {
    assertFalse(MediaCallers.allowed(10500, me, auto, false, true, false))
    assertFalse(MediaCallers.allowed(10500, me, "com.example.player", false, false, true))
  }

  @Test
  fun aPrivilegedMediaControllerGoesThrough() {
    assertTrue(MediaCallers.allowed(10600, me, "com.oem.mediacontrols", true, true, true))
  }
}
