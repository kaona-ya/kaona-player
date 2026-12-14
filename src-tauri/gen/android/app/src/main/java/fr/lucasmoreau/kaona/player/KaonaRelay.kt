package fr.lucasmoreau.kaona.player

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import java.io.BufferedInputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

/**
 * The phone as a relay for a Cast device (KaonaCast.kt): a Chromecast cannot
 * reach Lucas's Jellyfin (an address of his Tailscale network) nor a title
 * downloaded on the phone. Such a source gets a link on the phone's Wi-Fi
 * address, http://<phone>:<port>/r/<token>/<name>, and the phone fetches it
 * for the Cast device, ranges included (a seek asks for one).
 *
 * Only what Kaona registered is served, under an unguessable token; a public
 * https address (Uppwind, SoundCloud) goes to the Cast device as it is, unless
 * it wants headers a Cast device cannot send (SoundCloud's API: its token).
 *
 * The link travels in clear on the Wi-Fi, so the
 * token alone is not enough. The server listens on the Wi-Fi address only (not
 * 0.0.0.0), answers only the Cast device (RelayRoutes.admits), forgets every
 * link when the Cast ends and after six hours, never sends a CORS wildcard,
 * and never carries the source's headers to another host on a redirect.
 */
object KaonaRelay {
  private const val MAX_HEAD = 8 * 1024 // request line and headers, together
  private const val MAX_CLIENTS = 8
  private var server: ServerSocket? = null
  private val routes = RelayRoutes()
  private val clients = AtomicInteger(0)
  private val random = SecureRandom()

  /** The Cast device's address, from its session (null: unknown, see RelayRoutes.admits). */
  fun castTo(device: String?) {
    routes.allowDevice(device)
  }

  /** An address the Cast device can open for this source. */
  fun reachable(context: Context, url: String, headers: Map<String, String> = emptyMap()): String {
    if (headers.isEmpty() && !needsRelay(url)) return url
    val ip = wifiAddress(context) ?: return url
    val port = start(ip)
    val token = ByteArray(12).also { random.nextBytes(it) }.joinToString("") { "%02x".format(it) }
    routes.add(token, url, headers, System.currentTimeMillis())
    val name = Uri.parse(url).lastPathSegment?.replace(Regex("[^A-Za-z0-9._-]"), "")?.ifEmpty { null } ?: "audio"
    return "http://$ip:$port/r/$token/$name"
  }

  // A file of the phone, or a host the Cast device cannot reach: the tailnet
  // (*.ts.net, 100.64.0.0/10) or the phone itself.
  private fun needsRelay(url: String): Boolean {
    if (url.startsWith("file:") || url.contains("asset.localhost") || url.startsWith("asset:")) return true
    val host = try { Uri.parse(url).host ?: return false } catch (e: Exception) { return false }
    if (host.endsWith(".ts.net") || host == "localhost" || host.startsWith("127.")) return true
    val m = Regex("^100\\.(\\d+)\\.").find(host) ?: return false
    return m.groupValues[1].toInt() in 64..127
  }

  // The phone's address on the Wi-Fi (or a wire), under a VPN such as Tailscale.
  @Suppress("DEPRECATION")
  private fun wifiAddress(context: Context): String? {
    val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    for (n in cm.allNetworks) {
      val caps = cm.getNetworkCapabilities(n) ?: continue
      if (!caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) && !caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) continue
      if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue
      val props = cm.getLinkProperties(n) ?: continue
      props.linkAddresses.map { it.address }.firstOrNull { it is Inet4Address && !it.isLoopbackAddress }?.let { return it.hostAddress }
    }
    return null
  }

  // Listens on the Wi-Fi address only; a new address (another network) gets a
  // new socket, on the same port when it is free.
  @Synchronized
  private fun start(ip: String): Int {
    server?.let { s ->
      if (!s.isClosed && s.inetAddress?.hostAddress == ip) return s.localPort
      try { s.close() } catch (e: Exception) { /* closed */ }
    }
    val previous = server?.localPort ?: 0
    val addr = InetAddress.getByName(ip)
    val s = try { ServerSocket(previous, 16, addr) } catch (e: Exception) { ServerSocket(0, 16, addr) }
    server = s
    routes.allowSelf(ip)
    thread(name = "kaona-relay", isDaemon = true) {
      while (!s.isClosed) {
        val socket = try { s.accept() } catch (e: Exception) { break }
        if (clients.incrementAndGet() > MAX_CLIENTS) {
          clients.decrementAndGet()
          try { socket.close() } catch (e: Exception) { /* gone */ }
          continue
        }
        thread(name = "kaona-relay-c", isDaemon = true) {
          try { serve(socket) } finally { clients.decrementAndGet() }
        }
      }
    }
    android.util.Log.i("Kaona", "relais Cast sur le port ${s.localPort}")
    return s.localPort
  }

  /** The Cast ended: the socket closes and every link is forgotten. */
  @Synchronized
  fun stop() {
    try { server?.close() } catch (e: Exception) { /* closed */ }
    server = null
    routes.clear()
  }

  private fun serve(socket: Socket) {
    socket.use { sock ->
      try {
        sock.soTimeout = 15000
        val input = BufferedInputStream(sock.getInputStream())
        var budget = MAX_HEAD
        val request = readLine(input, budget) ?: return
        budget -= request.length + 2
        val headers = mutableMapOf<String, String>()
        while (true) {
          val line = readLine(input, budget) ?: return
          budget -= line.length + 2
          if (line.isEmpty()) break
          val i = line.indexOf(':')
          if (i > 0) headers[line.substring(0, i).trim().lowercase()] = line.substring(i + 1).trim()
        }
        val parts = request.split(" ")
        val method = parts.getOrNull(0) ?: ""
        val path = parts.getOrNull(1) ?: ""
        val token = Regex("^/r/([0-9a-f]+)").find(path)?.groupValues?.get(1)
        val route = token?.let { routes.get(it, System.currentTimeMillis()) }
        val out = sock.getOutputStream()
        if (route == null || (method != "GET" && method != "HEAD")) {
          out.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
          return
        }
        val client = sock.inetAddress?.hostAddress ?: ""
        if (!routes.admits(client)) {
          android.util.Log.w("Kaona", "relais : refusé à $client (lit : ${routes.who()})")
          out.write("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
          return
        }
        val cors = RelayRoutes.corsOrigin(headers["origin"])
        val file = localFile(route.url)
        if (file != null) serveFile(file, headers["range"], method == "HEAD", cors, out)
        else serveUrl(route.url, route.headers, headers["range"], method == "HEAD", cors, out)
      } catch (e: Exception) {
        /* the Cast device went away, or the source did */
      }
    }
  }

  private fun localFile(src: String): File? {
    val asset = Regex("^(?:asset://localhost/|https?://asset\\.localhost/)(.+)$").find(src)
    if (asset != null) return File(Uri.decode(asset.groupValues[1]))
    if (src.startsWith("file:")) return Uri.parse(src).path?.let { File(it) }
    return null
  }

  private fun corsHeaders(origin: String?): String =
    if (origin == null) "" else "Access-Control-Allow-Origin: $origin\r\nVary: Origin\r\n"

  private fun serveFile(file: File, range: String?, head: Boolean, cors: String?, out: OutputStream) {
    if (!file.isFile) { out.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray()); return }
    val size = file.length()
    val (from, to) = parseRange(range, size)
    val partial = range != null && from <= to
    val length = if (partial) to - from + 1 else size
    val head0 = StringBuilder()
      .append(if (partial) "HTTP/1.1 206 Partial Content\r\n" else "HTTP/1.1 200 OK\r\n")
      .append("Content-Type: ${mimeOf(file.name)}\r\n")
      .append("Content-Length: $length\r\n")
      .append("Accept-Ranges: bytes\r\n")
      .append(corsHeaders(cors))
    if (partial) head0.append("Content-Range: bytes $from-$to/$size\r\n")
    head0.append("Connection: close\r\n\r\n")
    out.write(head0.toString().toByteArray())
    if (head) return
    RandomAccessFile(file, "r").use { f ->
      f.seek(if (partial) from else 0)
      val buf = ByteArray(64 * 1024)
      var left = length
      while (left > 0) {
        val n = f.read(buf, 0, minOf(buf.size.toLong(), left).toInt())
        if (n <= 0) break
        out.write(buf, 0, n)
        left -= n
      }
    }
    out.flush()
  }

  // Redirects followed here, five at most: the source's headers (SoundCloud's
  // Authorization) only go on to the same host (RelayRoutes.headersFor).
  private fun serveUrl(src: String, extra: Map<String, String>, range: String?, head: Boolean, cors: String?, out: OutputStream) {
    val first = URL(src)
    var url = first
    var conn: HttpURLConnection
    var hops = 0
    while (true) {
      conn = url.openConnection() as HttpURLConnection
      for ((k, v) in RelayRoutes.headersFor(first, url, extra)) conn.setRequestProperty(k, v)
      conn.connectTimeout = 15000
      conn.readTimeout = 30000
      conn.instanceFollowRedirects = false
      if (head) conn.requestMethod = "HEAD"
      if (range != null) conn.setRequestProperty("Range", range)
      val code = conn.responseCode
      if (code !in listOf(301, 302, 303, 307, 308)) break
      val next = conn.getHeaderField("Location")?.let { try { URL(url, it) } catch (e: Exception) { null } }
      conn.disconnect()
      if (next == null || (next.protocol != "https" && next.protocol != "http") || ++hops > 5) {
        out.write("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
        return
      }
      url = next
    }
    val code = conn.responseCode
    val reason = when (code) { 200 -> "OK"; 206 -> "Partial Content"; 416 -> "Range Not Satisfiable"; else -> "Status" }
    val sb = StringBuilder("HTTP/1.1 $code $reason\r\n")
    for (h in listOf("Content-Type", "Content-Length", "Content-Range", "Accept-Ranges")) {
      conn.getHeaderField(h)?.let { sb.append("$h: $it\r\n") }
    }
    sb.append(corsHeaders(cors)).append("Connection: close\r\n\r\n")
    out.write(sb.toString().toByteArray())
    if (!head) {
      val body: InputStream? = try { conn.inputStream } catch (e: Exception) { conn.errorStream }
      body?.use { it.copyTo(out, 64 * 1024) }
    }
    out.flush()
    conn.disconnect()
  }

  // "bytes=a-b", "bytes=a-" or "bytes=-n"; the whole file when there is none.
  private fun parseRange(range: String?, size: Long): Pair<Long, Long> {
    val m = range?.let { Regex("bytes=(\\d*)-(\\d*)").find(it) } ?: return 0L to size - 1
    val a = m.groupValues[1]
    val b = m.groupValues[2]
    return when {
      a.isEmpty() && b.isNotEmpty() -> maxOf(0L, size - b.toLong()) to size - 1
      a.isNotEmpty() -> a.toLong() to (if (b.isEmpty()) size - 1 else minOf(b.toLong(), size - 1))
      else -> 0L to size - 1
    }
  }

  fun mimeOf(name: String): String = when (name.substringAfterLast('.', "").lowercase()) {
    "flac" -> "audio/flac"
    "m4a", "m4b", "aac", "mp4" -> "audio/mp4"
    "ogg", "oga" -> "audio/ogg"
    "opus" -> "audio/ogg"
    "wav" -> "audio/wav"
    "webm", "webma" -> "audio/webm"
    "m3u8" -> "application/x-mpegURL"
    "jpg", "jpeg" -> "image/jpeg"
    "png" -> "image/png"
    "webp" -> "image/webp"
    else -> "audio/mpeg"
  }

  // A line of the request, within what is left of MAX_HEAD; null past it.
  private fun readLine(input: InputStream, budget: Int): String? {
    val sb = StringBuilder()
    while (true) {
      val c = input.read()
      if (c == -1) return if (sb.isEmpty()) null else sb.toString()
      if (c == '\n'.code) return sb.toString().trimEnd('\r')
      if (sb.length >= budget) return null
      sb.append(c.toChar())
    }
  }
}
