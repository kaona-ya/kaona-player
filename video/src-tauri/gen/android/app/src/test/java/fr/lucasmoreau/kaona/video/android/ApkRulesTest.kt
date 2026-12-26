package fr.lucasmoreau.kaona.video.android

import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** Which update APK reaches Android's installer (ApkRules.kt). */
class ApkRulesTest {
  private val app = "fr.lucasmoreau.kaona.video.android"
  private val key = setOf("ab12")

  @Test
  fun theSameAppNewerAndSameKeyGoesThrough() {
    assertNull(ApkRules.refusal(app, app, 3000, 3001, key, key))
  }

  @Test
  fun anotherPackageIsRefused() {
    assertNotNull(ApkRules.refusal(app, "fr.evil.kaona", 3000, 9999, key, key))
    assertNotNull(ApkRules.refusal(app, null, 3000, 9999, key, key))
  }

  @Test
  fun anOlderOrEqualVersionIsRefused() {
    assertNotNull(ApkRules.refusal(app, app, 3000, 3000, key, key))
    assertNotNull(ApkRules.refusal(app, app, 3000, 2999, key, key))
    assertNotNull(ApkRules.refusal(app, app, 3000, Long.MIN_VALUE, key, key))
  }

  @Test
  fun anotherOrUnreadableKeyIsRefused() {
    assertNotNull(ApkRules.refusal(app, app, 3000, 3001, key, setOf("cd34")))
    assertNotNull(ApkRules.refusal(app, app, 3000, 3001, key, setOf("ab12", "cd34")))
    assertNotNull(ApkRules.refusal(app, app, 3000, 3001, key, emptySet()))
    assertNotNull(ApkRules.refusal(app, app, 3000, 3001, emptySet(), key))
  }
}
