# Keep JavascriptInterface bridge methods for KaonaVideoPlayer / KaonaVideoBridge
-keepattributes JavascriptInterface
-keepclassmembers class fr.lucasmoreau.kaona.video.android.KaonaVideoPlayer$KaonaVideoBridge {
    @android.webkit.JavascriptInterface <methods>;
    public *;
}
-keep class fr.lucasmoreau.kaona.video.android.KaonaVideoPlayer { *; }
-keep class fr.lucasmoreau.kaona.video.android.KaonaVideoPlayer$* { *; }
# L'extension FFmpeg de Media3 : DefaultRenderersFactory la charge par réflexion, son JNI appelle ses méthodes.
-keep class androidx.media3.decoder.ffmpeg.** { *; }

-keepclassmembers class * extends app.tauri.plugin.Plugin {
    @app.tauri.annotation.Command <methods>;
    @app.tauri.annotation.PermissionCallback <methods>;
}

# Le cast direct (KaonaCast.kt) : le pont de la page et le fournisseur nommé dans le manifeste.
-keepclassmembers class fr.lucasmoreau.kaona.video.android.KaonaCast$Bridge {
    @android.webkit.JavascriptInterface <methods>;
    public *;
}
-keep class fr.lucasmoreau.kaona.video.android.KaonaCast { *; }
-keep class fr.lucasmoreau.kaona.video.android.KaonaCast$* { *; }
-keep class fr.lucasmoreau.kaona.video.android.KaonaCastOptionsProvider { *; }

# Sous-titres ASS (ass-media) : son lecteur MKV lit deux champs privés de MatroskaExtractor par réflexion,
# et libass appelle ses classes Kotlin depuis le code natif.
-keepclassmembers class androidx.media3.extractor.mkv.MatroskaExtractor {
    *** extractorOutput;
    *** subtitleSample;
}
-keep class io.github.peerless2012.ass.** { *; }
