package fr.lucasmoreau.kaona.video.android

/**
 * Where an update may be downloaded from: one of the build's addresses (BuildConfig.KAONA_UPDATE_PREFIXES, separated
 * by commas), each « https://…/v1/updates/ ». An empty or incomplete one accepts nothing. Without Android: tested on
 * the JVM (UpdateAddressTest.kt).
 */
internal object UpdateAddress {
    fun accepts(url: String, prefixes: String): Boolean =
        prefixes.split(',').map { it.trim() }.any { it.matches(PREFIX) && url.startsWith(it) }

    private val PREFIX = Regex("https://[A-Za-z0-9.-]+/v1/updates/")
}
