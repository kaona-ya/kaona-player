package fr.lucasmoreau.kaona.player

/** The addresses as Android's log shows them. */
internal object LogText {
  private val ADDRESS = Regex("""://(?:[^\s"<>/?#\\]*@)?([^\s"<>?#]*)(?:[?#][^\s"<>]*)?""")

  /** [text] with each address cut to its scheme, host and path: no query, no fragment, no `user:password@`. */
  fun short(text: String): String = ADDRESS.replace(text) { "://" + it.groupValues[1] }
}
