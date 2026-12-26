package fr.lucasmoreau.kaona.video.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URL
import kotlin.concurrent.thread

/** What the native side writes to its Jellyfin stays with that server (OwnHost.kt, KaonaRemoteService.kt). */
class OwnHostTest {
  /** A small server on this computer: `answer(path)` is the status line and its headers; `got`: « METHOD path session body ». */
  private class Site(val answer: (String) -> String) : AutoCloseable {
    private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    val port = socket.localPort
    val got = java.util.Collections.synchronizedList(mutableListOf<String>())
    init {
      thread(isDaemon = true) {
        while (!socket.isClosed) {
          try {
            socket.accept().use { s ->
              val input = s.getInputStream().bufferedReader()
              val lines = generateSequence(input::readLine).takeWhile { it.isNotEmpty() }.toList()
              fun header(name: String) = lines.firstOrNull { it.startsWith("$name:", true) }?.substringAfter(":")?.trim() ?: ""
              val body = CharArray(header("Content-Length").toIntOrNull() ?: 0).also { var n = 0; while (n < it.size) n += input.read(it, n, it.size - n) }
              val (method, path) = lines.first().split(" ")
              got.add("$method $path ${header("Authorization")} ${String(body)}".trim())
              s.getOutputStream().write("HTTP/1.1 ${answer(path)}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
            }
          } catch (_: Exception) { /* closed */ }
        }
      }
    }
    override fun close() = socket.close()
  }
  private val session = mapOf("Authorization" to "made-up")
  private fun tell(url: String) = OwnHost.ask(url, session, "{\"a\":1}", 3000)

  @Test
  fun whatIsWrittenStaysWithTheServerItIsFor() {
    Site { "200 OK" }.use { other ->
      for (status in listOf("301 Moved", "302 Found", "303 See Other", "307 Temporary", "308 Permanent")) {
        Site { "$status\r\nLocation: http://localhost:${other.port}/x" }.use { own ->
          assertEquals(status.take(3).toInt(), tell("http://127.0.0.1:${own.port}/Full")?.status)
          assertEquals(listOf("POST /Full made-up {\"a\":1}"), own.got.toList())
        }
      }
      assertEquals("nothing asked of the other host", 0, other.got.size)
    }
  }

  @Test
  fun onTheSameHostTheMethodAndTheBodyAreKept() {
    for ((status, then) in listOf("301 Moved" to "POST", "302 Found" to "POST", "303 See Other" to "GET", "307 Temporary" to "POST", "308 Permanent" to "POST")) {
      Site { path -> if (path == "/Full") "$status\r\nLocation: /base/Full" else "204 No Content" }.use { own ->
        val answer = tell("http://127.0.0.1:${own.port}/Full")
        assertTrue(status, answer!!.ok)
        assertEquals(status, listOf("POST /Full made-up {\"a\":1}", if (then == "GET") "GET /base/Full made-up" else "POST /base/Full made-up {\"a\":1}"), own.got.toList())
        assertEquals("http://127.0.0.1:${own.port}/base", OwnHost.baseOf(answer.url, "/Full"))
      }
    }
  }

  @Test
  fun theAddressThatAnsweredIsTheOneOfTheSocket() {
    assertEquals("https://media.example:8920/base", OwnHost.baseOf(URL("https://media.example:8920/base/Sessions/Capabilities/Full?x=1"), "/Sessions/Capabilities/Full"))
    assertNull(OwnHost.baseOf(URL("https://media.example/elsewhere"), "/Sessions/Capabilities/Full"))
  }

  @Test
  fun neverFromHttpsToHttp() {
    fun goes(from: String, to: String) = OwnHost.sameServer(URL(from), URL(to))
    assertTrue(goes("http://media.example:8096/a", "https://media.example/a"))
    assertTrue(goes("https://media.example/a", "https://MEDIA.example:8920/b"))
    assertFalse(goes("https://media.example/a", "http://media.example/a"))
    assertFalse(goes("https://media.example/a", "https://elsewhere.example/a"))
    assertFalse(goes("http://media.example/a", "file:///a"))
  }
}
