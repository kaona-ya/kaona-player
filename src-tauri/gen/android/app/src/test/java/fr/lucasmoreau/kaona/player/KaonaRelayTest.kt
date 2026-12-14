package fr.lucasmoreau.kaona.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.URL

/**
 * The Cast relay's rules (RelayRoutes.kt) without a phone
 * (`./gradlew :app:testArm64DebugUnitTest`).
 */
class KaonaRelayTest {
  private val hour = 60 * 60 * 1000L

  @Test
  fun linksExpireAfterSixHours() {
    val r = RelayRoutes()
    r.add("a", "https://nas.tailnet-demo.ts.net/x.flac", emptyMap(), 0L)
    assertNotNull(r.get("a", 6 * hour))
    assertNull(r.get("a", 6 * hour + 1))
    assertNull("an expired link is forgotten", r.get("a", 0L))
  }

  @Test
  fun onlyTheLastLinksAreKept() {
    val r = RelayRoutes(keep = 3)
    for (i in 1..5) r.add("t$i", "file:///x$i.mp3", emptyMap(), 0L)
    assertEquals(3, r.size())
    assertNull(r.get("t1", 0L))
    assertNull(r.get("t2", 0L))
    assertNotNull(r.get("t5", 0L))
  }

  @Test
  fun clearForgetsEverything() {
    val r = RelayRoutes()
    r.add("a", "file:///x.mp3", mapOf("Authorization" to "OAuth x"), 0L)
    r.allowDevice("192.168.5.10")
    r.allowSelf("192.168.5.1")
    r.clear()
    assertNull(r.get("a", 0L))
    assertEquals(0, r.size())
  }

  @Test
  fun onlyTheCastDeviceIsAdmitted() {
    val r = RelayRoutes()
    r.allowDevice("192.168.5.10")
    r.allowSelf("192.168.5.1")
    assertTrue(r.admits("192.168.5.10"))
    assertTrue("the phone itself", r.admits("192.168.5.1"))
    assertFalse(r.admits("192.168.5.66"))
    assertTrue("still the device", r.admits("192.168.5.10"))
  }

  @Test
  fun withoutTheDevicesAddressTheFirstClientIsTheOnlyOne() {
    val r = RelayRoutes()
    r.allowSelf("192.168.5.1")
    assertTrue(r.admits("192.168.5.10"))
    assertFalse(r.admits("192.168.5.66"))
    assertTrue(r.admits("192.168.5.10"))
    r.clear()
    assertTrue("a new Cast, a new device", r.admits("192.168.5.66"))
  }

  @Test
  fun aNewSocketKeepsTheDevice() {
    val r = RelayRoutes()
    r.allowDevice("192.168.5.10")
    r.allowSelf("192.168.5.1")
    r.allowSelf("192.168.5.5") // another Wi-Fi address: the device stays the only one
    assertTrue(r.admits("192.168.5.10"))
    assertFalse(r.admits("192.168.5.66"))
    assertEquals("192.168.5.10", r.who())
  }

  @Test
  fun headersStayOnTheSameHost() {
    val auth = mapOf("Authorization" to "OAuth secret")
    val api = URL("https://api.soundcloud.com/tracks/1/stream")
    assertEquals(auth, RelayRoutes.headersFor(api, URL("https://api.soundcloud.com/x"), auth))
    assertEquals(emptyMap<String, String>(), RelayRoutes.headersFor(api, URL("https://cf-media.sndcdn.com/a.mp3"), auth))
    assertEquals("no downgrade to http", emptyMap<String, String>(), RelayRoutes.headersFor(api, URL("http://api.soundcloud.com/x"), auth))
  }

  @Test
  fun noCorsWildcard() {
    assertEquals("https://www.gstatic.com", RelayRoutes.corsOrigin("https://www.gstatic.com"))
    assertNull(RelayRoutes.corsOrigin(null))
    assertNull(RelayRoutes.corsOrigin("*"))
    assertNull(RelayRoutes.corsOrigin("http://192.168.5.66"))
    assertNull(RelayRoutes.corsOrigin("https://x.example\r\nSet-Cookie: a=b"))
    assertNull(RelayRoutes.corsOrigin("null"))
  }

}
