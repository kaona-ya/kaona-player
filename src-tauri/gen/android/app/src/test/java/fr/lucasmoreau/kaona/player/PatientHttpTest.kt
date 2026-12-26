package fr.lucasmoreau.kaona.player

import fr.lucasmoreau.kaona.video.android.PatientHttp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.io.InterruptedIOException

/** PatientHttp.kt without a box: what happens after « too many requests ». */
class PatientHttpTest {
  private class TooMany : IOException()

  private val waited = mutableListOf<Long>()
  private var closed = 0
  private var asked = 0

  private fun <T> run(sleep: (Long) -> Unit = { waited += it }, ask: () -> T): T =
    PatientHttp.patiently({ if (it is TooMany) 5_500L else null }, { closed++ }, sleep) { asked++; ask() }

  @Test fun `a site that asks for one second is still given five and a half`() = assertEquals(5_500L, PatientHttp.waitMs("1"))

  @Test fun `no header, or a date, gives the shortest wait`() {
    assertEquals(5_500L, PatientHttp.waitMs(null))
    assertEquals(5_500L, PatientHttp.waitMs("Wed, 23 Dec 2026 12:00:00 GMT"))
    assertEquals(5_500L, PatientHttp.waitMs("-4"))
  }

  @Test fun `a longer wait is followed, up to twenty seconds`() {
    assertEquals(9_000L, PatientHttp.waitMs(" 9 "))
    assertEquals(20_000L, PatientHttp.waitMs("600"))
  }

  @Test fun `an answer at once is given at once`() {
    assertEquals(7L, run { 7L })
    assertEquals(0, closed)
    assertTrue(waited.isEmpty())
  }

  @Test fun `the same question is put again after each wait`() {
    assertEquals("film", run { if (asked < 3) throw TooMany() else "film" })
    assertEquals(3, asked)
    assertEquals(2, closed)
    assertEquals(listOf(5_500L, 5_500L), waited)
  }

  @Test fun `a site that never agrees is left after four waits`() {
    assertThrows(TooMany::class.java) { run<Unit> { throw TooMany() } }
    assertEquals(5, asked)
    assertEquals(4, waited.size)
  }

  @Test fun `any other failure is not waited for`() {
    assertThrows(IOException::class.java) { run<Unit> { throw IOException("cut") } }
    assertEquals(1, asked)
    assertTrue(waited.isEmpty())
  }

  @Test fun `closing the film ends the wait`() {
    assertThrows(InterruptedIOException::class.java) { run<Unit>({ throw InterruptedException() }) { throw TooMany() } }
    assertEquals(1, asked)
    assertTrue(Thread.interrupted())
  }
}
