package fr.lucasmoreau.kaona.video.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The box's « Écouter sur » server reads a bounded request (AudioShare.kt). */
class ShareRequestTest {
  private fun read(s: String, max: Int = ShareRequest.MAX_HEAD) = ShareRequest.readRequestLine(s.byteInputStream(Charsets.ISO_8859_1), max)

  @Test
  fun theRequestLineOnceTheHeadersAreRead() {
    assertEquals("GET /sync HTTP/1.1", read("GET /sync HTTP/1.1\r\nHost: 192.0.2.10:47830\r\nAccept: text/event-stream\r\n\r\n"))
    assertEquals("GET /sync HTTP/1.1", read("GET /sync HTTP/1.1\nHost: x\n\n"))
  }

  @Test
  fun thePcsOutputsStillFit() {
    // Twelve outputs, as the PC sends them (video/src/app/app.js reportOutputs), encoded: a few KiB.
    val d = "%7B%22name%22%3A%22wasapi%2F%7B0.0.0.00000000%7D.%7Bdeadbeef-0000-0000-0000-000000000000%7D%22%2C%22label%22%3A%22Haut-parleurs%20(Realtek)%22%7D%2C".repeat(12)
    val line = "GET /outputs?d=$d HTTP/1.1"
    assertEquals(line, read("$line\r\nHost: x\r\n\r\n"))
  }

  @Test
  fun onlyTheAddressWithTheTokenIsServed() {
    val token = ShareRequest.newToken()
    assertEquals(true, Regex("[0-9a-f]{32}").matches(token))
    assertEquals(false, token == ShareRequest.newToken())
    assertEquals("sync", ShareRequest.wanted("GET /sync/$token HTTP/1.1", token))
    assertEquals("outputs:%7B%7D", ShareRequest.wanted("GET /outputs/$token?d=%7B%7D HTTP/1.1", token))
    for (path in listOf("/sync", "/sync/", "/sync/${ShareRequest.newToken()}", "/outputs?d=x", "/outputs/?d=$token", "/$token", "/other/$token", "/sync/x?/$token")) {
      assertNull(path, ShareRequest.wanted("GET $path HTTP/1.1", token))
    }
    assertNull(ShareRequest.wanted("POST /sync/$token HTTP/1.1", token))
    assertNull(ShareRequest.wanted("GET /sync/ HTTP/1.1", ""))
  }

  @Test
  fun tooLongCutOrEmptyIsRefused() {
    assertNull(read("GET /" + "a".repeat(ShareRequest.MAX_HEAD) + " HTTP/1.1\r\n\r\n"))
    assertNull(read("GET /sync HTTP/1.1\r\nX-Big: " + "a".repeat(ShareRequest.MAX_HEAD) + "\r\n\r\n"))
    assertNull(read("GET /sync HTTP/1.1\r\nHost: x\r\n"))
    assertNull(read(""))
    assertNull(read("\r\n"))
    assertNull(read("GET /sync HTTP/1.1\r\n\r\n", max = 10))
  }
}
