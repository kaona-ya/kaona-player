package fr.lucasmoreau.kaona.video.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import kotlin.concurrent.thread

/** The « Reprendre » row reads its Jellyfin; the token goes to that server only (HomeResume.kt, OwnHost.kt). */
class HomeResumeTest {
  /** A small server on this computer: `answer(path)` is the status line and its headers; `got` keeps path and token. */
  private class Site(val answer: (String) -> String) : AutoCloseable {
    private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    val port = socket.localPort
    val got = java.util.Collections.synchronizedList(mutableListOf<Pair<String, String>>())
    init {
      thread(isDaemon = true) {
        while (!socket.isClosed) {
          try {
            socket.accept().use { s ->
              val lines = generateSequence(s.getInputStream().bufferedReader()::readLine).takeWhile { it.isNotEmpty() }.toList()
              val path = lines.first().split(" ")[1]
              got.add(path to (lines.firstOrNull { it.startsWith("X-Emby-Token:", true) }?.substringAfter(":")?.trim() ?: ""))
              val body = "{\"Items\":[]}"
              s.getOutputStream().write("HTTP/1.1 ${answer(path)}\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n$body".toByteArray())
            }
          } catch (_: Exception) { /* closed */ }
        }
      }
    }
    override fun close() = socket.close()
  }

  @Test
  fun theTokenStaysWithTheServerItIsFor() {
    Site { "200 OK" }.use { other ->
      for (status in listOf("301 Moved", "302 Found", "303 See Other", "307 Temporary", "308 Permanent")) {
        Site { "$status\r\nLocation: http://localhost:${other.port}/x" }.use { own ->
          assertNull(status, HomeResume.read("http://127.0.0.1:${own.port}/Items", "made-up"))
          assertEquals(listOf("/Items" to "made-up"), own.got.toList())
        }
      }
      assertEquals("nothing asked of the other host", 0, other.got.size)
    }
  }

  @Test
  fun aRedirectionOfTheSameHostIsFollowedWithIt() {
    for (status in listOf("302 Found", "307 Temporary", "308 Permanent")) {
      Site { path -> if (path == "/Items") "$status\r\nLocation: /base/Items" else "200 OK" }.use { own ->
        assertEquals("{\"Items\":[]}", HomeResume.read("http://127.0.0.1:${own.port}/Items", "made-up"))
        assertEquals(listOf("/Items" to "made-up", "/base/Items" to "made-up"), own.got.toList())
      }
    }
    Site { "302 Found\r\nLocation: /Items" }.use { own ->
      assertNull(HomeResume.read("http://127.0.0.1:${own.port}/Items", "made-up"))
      assertEquals("ten steps at most", 11, own.got.size)
    }
  }
}
