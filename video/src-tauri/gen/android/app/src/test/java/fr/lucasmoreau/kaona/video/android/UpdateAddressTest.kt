package fr.lucasmoreau.kaona.video.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The addresses an update is taken from (UpdateAddress.kt). */
class UpdateAddressTest {
  private val both = "https://api.example.com/v1/updates/,https://files.example.com/v1/updates/"

  @Test
  fun eachAddressOfTheBuildIsAccepted() {
    assertTrue(UpdateAddress.accepts("https://api.example.com/v1/updates/video/files/a.apk", both))
    assertTrue(UpdateAddress.accepts("https://files.example.com/v1/updates/video/files/a.apk", both))
    assertTrue(UpdateAddress.accepts("https://files.example.com/v1/updates/a.apk", " https://api.example.com/v1/updates/ , https://files.example.com/v1/updates/ "))
  }

  @Test
  fun anyOtherIsRefused() {
    for (url in listOf(
      "https://evil.example/v1/updates/a.apk",
      "http://files.example.com/v1/updates/a.apk",
      "https://files.example.com/a.apk",
      "https://files.example.com.evil.example/v1/updates/a.apk",
      "https://files.example.com@evil.example/v1/updates/a.apk",
      "",
    )) assertFalse(url, UpdateAddress.accepts(url, both))
    assertFalse(UpdateAddress.accepts("https://files.example.com/v1/updates/a.apk", "https://api.example.com/v1/updates/"))
  }

  @Test
  fun anEmptyOrIncompleteAddressAcceptsNothing() {
    for (prefixes in listOf("", ",", " , ", "https://", "https:///v1/updates/", "/v1/updates/", "http://api.example.com/v1/updates/")) {
      assertFalse(prefixes, UpdateAddress.accepts("https://api.example.com/v1/updates/a.apk", prefixes))
      assertFalse(prefixes, UpdateAddress.accepts("http://api.example.com/v1/updates/a.apk", prefixes))
    }
  }
}
