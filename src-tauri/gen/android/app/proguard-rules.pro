# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile
# WorkManager (KaonaDownloads.kt): Room makes its database by reflection
# (WorkDatabase_Impl) and WorkManager its workers by name; R8 would strip
# them and the release build would crash at launch.
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class androidx.work.impl.WorkDatabase_Impl { *; }
-keep class * extends androidx.work.ListenableWorker { <init>(android.content.Context, androidx.work.WorkerParameters); }

# KaonaPlugin (Tauri): its commands and the answer to a permission request
# (mediaAccessAnswered) are found by name.
-keepclassmembers class * extends app.tauri.plugin.Plugin {
    @app.tauri.annotation.Command <methods>;
    @app.tauri.annotation.PermissionCallback <methods>;
}

# Kaolu Player (Google TV) : le natif de Kaona Video (ponts de la page appelés par leur nom, réflexion de libass).
-keepattributes JavascriptInterface
-keep class fr.lucasmoreau.kaona.video.android.** { *; }
# L'extension FFmpeg de Media3 : DefaultRenderersFactory la charge par réflexion, son JNI appelle ses méthodes.
-keep class androidx.media3.decoder.ffmpeg.** { *; }
-keepclassmembers class androidx.media3.extractor.mkv.MatroskaExtractor {
    *** extractorOutput;
    *** subtitleSample;
}
-keep class io.github.peerless2012.ass.** { *; }
