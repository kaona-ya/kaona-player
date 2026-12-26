package fr.lucasmoreau.kaona.video.android

import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.HttpDataSource
import java.io.IOException
import java.io.InterruptedIOException

/**
 * Un site qui répond « trop de demandes » (HTTP 429) : attendre ici, puis reposer la même demande, sans que le lecteur
 * voie le refus. Un film WebM en demande trois coup sur coup pour démarrer (début, index en fin de fichier, première
 * image) ; le site des films de démonstration en laisse passer deux, puis une toutes les 5 secondes, alors qu'il
 * annonce « Retry-After: 1 ». Laissé à media3, le refus arrête le film : ses essais sont trop rapprochés, et après un
 * refus de l'index il ne reprend pas au bon endroit du fichier.
 */
@androidx.annotation.OptIn(markerClass = [UnstableApi::class])
class PatientHttp private constructor(private val site: HttpDataSource) : HttpDataSource by site {
    class Factory(private val sites: HttpDataSource.Factory) : DataSource.Factory {
        override fun createDataSource(): DataSource = PatientHttp(sites.createDataSource())
    }

    override fun open(dataSpec: DataSpec): Long = patiently(::refusedFor, { site.close() }) { site.open(dataSpec) }

    companion object {
        private const val TOO_MANY_REQUESTS = 429
        private const val SHORTEST_MS = 5_500L
        private const val LONGEST_MS = 20_000L
        private const val MOST_WAITS = 4

        /** L'attente demandée par le site, en secondes, entre 5,5 et 20 s ; sans elle (ou une date), la plus courte. */
        fun waitMs(retryAfter: String?): Long =
            ((retryAfter?.trim()?.toLongOrNull() ?: 0L).coerceIn(0L, 3600L) * 1000L).coerceIn(SHORTEST_MS, LONGEST_MS)

        /** Combien attendre après cet échec ; null pour tout échec qui n'est pas « trop de demandes ». */
        private fun refusedFor(e: IOException): Long? {
            val refused = e as? HttpDataSource.InvalidResponseCodeException ?: return null
            if (refused.responseCode != TOO_MANY_REQUESTS) return null
            return waitMs(refused.headerFields.entries.firstOrNull { it.key.equals("Retry-After", ignoreCase = true) }?.value?.firstOrNull())
        }

        /** `ask` jusqu'à une réponse : après un refus, `close`, l'attente, puis la même demande ; quatre attentes au plus. */
        fun <T> patiently(refusedFor: (IOException) -> Long?, close: () -> Unit, sleep: (Long) -> Unit = Thread::sleep, ask: () -> T): T {
            var waits = 0
            while (true) {
                try {
                    return ask()
                } catch (e: IOException) {
                    val ms = refusedFor(e)
                    if (ms == null || waits++ >= MOST_WAITS) throw e
                    close()
                    try {
                        sleep(ms)
                    } catch (_: InterruptedException) {
                        // Le film a été fermé, ou déplacé ailleurs, pendant l'attente.
                        Thread.currentThread().interrupt()
                        throw InterruptedIOException()
                    }
                }
            }
        }
    }
}
