package fr.lucasmoreau.kaona.player

/**
 * The Cast relay's rules (KaonaRelay.kt), without Android: tested on the JVM
 * (KaonaRelayTest.kt).
 *
 * - A token opens one source for six hours at most, and only the last `keep`
 *   ones (the queue moves on); `clear()` forgets them all (end of the Cast).
 * - Only the Cast device may use a token: its address, given by the Cast
 *   session, and the phone's own. When the session gives none, the first
 *   client that presents a valid token becomes the only one, until `clear()`.
 */
class RelayRoutes(private val keep: Int = 40, private val ttlMs: Long = 6 * 60 * 60 * 1000L) {
  class Route(val url: String, val headers: Map<String, String>, val createdAt: Long)

  private val routes = LinkedHashMap<String, Route>()
  private var device: String? = null
  private var self: String? = null
  private var locked: String? = null

  @Synchronized
  fun add(token: String, url: String, headers: Map<String, String>, now: Long) {
    routes[token] = Route(url, headers, now)
    while (routes.size > keep) routes.remove(routes.keys.first())
  }

  /** The source of a token, or null (unknown, or older than six hours). */
  @Synchronized
  fun get(token: String, now: Long): Route? {
    val r = routes[token] ?: return null
    if (now - r.createdAt > ttlMs || now < r.createdAt) {
      routes.remove(token)
      return null
    }
    return r
  }

  @Synchronized
  fun size(): Int = routes.size

  /** The Cast device's address, from its session (null: unknown). */
  @Synchronized
  fun allowDevice(device: String?) {
    this.device = device?.ifEmpty { null }
  }

  /** The phone's own address on the Wi-Fi. */
  @Synchronized
  fun allowSelf(self: String?) {
    this.self = self?.ifEmpty { null }
  }

  /** Who may read now, for the journal (never a token). */
  @Synchronized
  fun who(): String = device ?: locked ?: "personne encore"

  /** Whether this client, which presented a valid token, may read. */
  @Synchronized
  fun admits(client: String): Boolean {
    if (client == self || client == "127.0.0.1" || client == "::1") return true
    device?.let { return client == it }
    val first = locked ?: client.also { locked = it }
    return first == client
  }

  @Synchronized
  fun clear() {
    routes.clear()
    device = null
    locked = null
  }

  companion object {
    /**
     * The headers a redirect may carry on: the source's own (SoundCloud's
     * Authorization) only to the same host in https, never elsewhere.
     */
    fun headersFor(from: java.net.URL, to: java.net.URL, extra: Map<String, String>): Map<String, String> {
      val sameHost = from.host.equals(to.host, ignoreCase = true) && from.protocol == to.protocol
      return if (sameHost) extra else emptyMap()
    }

    /** CORS for a page on the Cast device (the receiver, in https), never a wildcard. */
    fun corsOrigin(origin: String?): String? =
      origin?.takeIf { Regex("^https://[A-Za-z0-9.-]+(:\\d+)?$").matches(it) }
  }
}
