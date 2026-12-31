package fr.lucasmoreau.kaona.player

import org.junit.Assert.assertEquals
import org.junit.Test

/** The addresses as Android's log shows them (LogText.kt). */
class LogTextTest {
  @Test
  fun anAddressKeepsItsHostAndPathOnly() {
    assertEquals("erreur sur https://music.example.com/Audio/12/stream", LogText.short("erreur sur https://music.example.com/Audio/12/stream?static=true&api_key=invented"))
    assertEquals("http://music.example.com:4533/rest/stream.view", LogText.short("http://alice:invented@music.example.com:4533/rest/stream.view?u=alice&t=aa&s=bb"))
  }

  @Test
  fun theWordsAroundStay() {
    assertEquals("a \"https://b.example.com/2\" puis ? fin @ 3", LogText.short("a \"https://b.example.com/2#k=v\" puis ? fin @ 3"))
  }
}
