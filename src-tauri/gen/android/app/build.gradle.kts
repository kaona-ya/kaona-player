import java.util.Properties
import javax.inject.Inject
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// The release key (never in the repository), from the environment only:
//   KAONA_ANDROID_KEYSTORE          the keystore file
//   KAONA_ANDROID_KEYSTORE_PASSWORD its password (or KAONA_ANDROID_KEYSTORE_PASSWORD_FILE: a file holding it)
//   KAONA_ANDROID_KEY_ALIAS         the key's alias
// Without all three the release APK comes out unsigned (a warning says so). One
// key for every build: Android installs an update over the app only when it is
// signed by the same key.
fun envOrFile(name: String): String? =
    System.getenv(name)?.takeIf { it.isNotEmpty() }
        ?: System.getenv("${name}_FILE")?.takeIf { it.isNotEmpty() }?.let { File(it) }?.takeIf { it.exists() }?.readText()?.trim()
val releaseKeystore = System.getenv("KAONA_ANDROID_KEYSTORE")?.takeIf { it.isNotEmpty() }?.let(::File)?.takeIf { it.exists() }
val releasePassword = envOrFile("KAONA_ANDROID_KEYSTORE_PASSWORD")
val releaseAlias = System.getenv("KAONA_ANDROID_KEY_ALIAS")?.takeIf { it.isNotEmpty() }
if (releaseKeystore == null || releasePassword == null || releaseAlias == null) {
    logger.warn("Kaona : KAONA_ANDROID_KEYSTORE, KAONA_ANDROID_KEYSTORE_PASSWORD(_FILE) ou KAONA_ANDROID_KEY_ALIAS absent, APK de release non signée")
}

android {
    compileSdk = 37
    signingConfigs {
        if (releaseKeystore != null && releasePassword != null && releaseAlias != null) {
            create("release") {
                storeFile = releaseKeystore
                storePassword = releasePassword
                keyAlias = releaseAlias
                keyPassword = releasePassword
            }
        }
    }
    namespace = "fr.lucasmoreau.kaona.player"
    defaultConfig {
        // Music servers are the user's, often plain http on the home network
        // (Subsonic, Jellyfin): the release build reaches them too.
        manifestPlaceholders["usesCleartextTraffic"] = "true"
        applicationId = "fr.lucasmoreau.kaona.player"
        minSdk = 26
        targetSdk = 37
        // The Video part on a phone (feat/android-video): built in, but asleep until -PkaonaVideoPhone=true, so
        // that Kaona Music on a phone stays exactly as it was until the shell's Musique | Vidéo switch comes.
        buildConfigField("boolean", "KAONA_VIDEO_PHONE", ((project.findProperty("kaonaVideoPhone") as String?) == "true").toString())
        // The Google Play build (-PkaonaPlay=true): Play updates the app, so it has no updater of its own
        // (MainActivity tells the page, KaonaPlugin.installApk refuses); the APK from the site keeps it.
        buildConfigField("boolean", "KAONA_PLAY", ((project.findProperty("kaonaPlay") as String?) == "true").toString())
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        // Where the app may fetch its updates from, separated by commas (UpdateAddress.kt): the public address of
        // kaona-api (the KAONA_API variable) and the one its answers give the files (KAONA_UPDATE_FILES_URL), or
        // -PkaonaUpdatePrefix=https://…/v1/updates/ in their place. Empty: no update is accepted.
        val updatePrefixes = (project.findProperty("kaonaUpdatePrefix") as String?)
            ?: listOf("KAONA_API", "KAONA_UPDATE_FILES_URL")
                .mapNotNull { System.getenv(it)?.trim()?.trimEnd('/')?.takeIf(String::isNotEmpty) }
                .distinct()
                .joinToString(",") { "$it/v1/updates/" }
        buildConfigField("String", "KAONA_UPDATE_PREFIXES", "\"$updatePrefixes\"")
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            signingConfigs.findByName("release")?.let { signingConfig = it }
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
    // Every language stays in the app that Google Play delivers: the language chosen in the app may not be the phone's.
    bundle {
        language {
            enableSplit = false
        }
    }
    // Les licences de l'extension FFmpeg dans l'APK (assets/licenses/media3-ffmpeg : LGPL-2.1, Apache-2.0, SOURCE.txt).
    sourceSets.getByName("main").assets.srcDir("../../../../vendor/media3-ffmpeg/assets")
    // The Google Play build (-PkaonaPlay=true): src/play/AndroidManifest.xml is merged over the main one and
    // removes REQUEST_INSTALL_PACKAGES; the APK published for direct updates keeps it.
    if ((project.findProperty("kaonaPlay") as String?) == "true") {
        sourceSets.getByName("release").manifest.srcFile("src/play/AndroidManifest.xml")
    }
}

// The repository's THIRD-PARTY-NOTICES.md, NOTICE and licenses/ go into the APK (assets/notices/), as in
// the desktop builds. A missing file stops the build (scripts/check-notices.mjs checks it too).
abstract class KaonaNotices : DefaultTask() {
    @get:InputFile abstract val thirdPartyNotices: RegularFileProperty
    @get:InputFile abstract val notice: RegularFileProperty
    @get:InputDirectory abstract val licenses: DirectoryProperty
    @get:OutputDirectory abstract val outputDir: DirectoryProperty
    @get:Inject abstract val fs: FileSystemOperations

    @TaskAction
    fun copy() {
        fs.sync {
            from(thirdPartyNotices) { into("notices") }
            from(notice) { into("notices") }
            from(licenses) { into("notices/licenses") }
            into(outputDir)
        }
    }
}

val kaonaNotices = tasks.register<KaonaNotices>("kaonaNotices") {
    thirdPartyNotices.set(file("../../../../THIRD-PARTY-NOTICES.md"))
    notice.set(file("../../../../NOTICE"))
    licenses.set(file("../../../../licenses"))
    outputDir.set(layout.buildDirectory.dir("generated/kaona-notices"))
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(kaonaNotices, KaonaNotices::outputDir)
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    // The sound on Android (KaonaAudio.kt): plays with the phone locked.
    implementation("androidx.media3:media3-exoplayer:1.8.0")
    implementation("androidx.media3:media3-exoplayer-hls:1.8.0")
    // Downloads with the app closed (KaonaDownloads.kt).
    implementation("androidx.work:work-runtime-ktx:2.9.1")
    // Google Cast (KaonaCast.kt): the same engine plays on a Chromecast or a TV.
    implementation("androidx.media3:media3-cast:1.8.0")
    implementation("androidx.mediarouter:mediarouter:1.7.0")
    // Kaolu Player's Video (KaonaVideoPlayer.kt, from the Google TV build): Dolby Vision, FFmpeg audio decoders
    // (Media3's FFmpeg extension, below), styled subtitles (libass). media3 goes to 1.8.0 for both (Kaona Video had it).
    implementation("androidx.media3:media3-exoplayer-dash:1.8.0")
    implementation("androidx.media3:media3-ui:1.8.0")
    implementation("androidx.media3:media3-common:1.8.0")
    // L'extension FFmpeg de Media3 (son seulement : DTS, TrueHD, Dolby… quand l'appareil ne les décode pas), FFmpeg
    // en LGPL-2.1. Construite par scripts/android-ffmpeg/build.sh, contrôlée par scripts/check-android-ffmpeg.mjs ;
    // sa version suit celle de media3 (à reconstruire à chaque montée). media3-decoder : le module dont elle dépend.
    implementation(files("../../../../vendor/media3-ffmpeg/media3-ffmpeg-1.8.0.aar"))
    implementation("androidx.media3:media3-decoder:1.8.0")
    implementation("io.github.peerless2012:ass-media:0.5.1")
    implementation("io.github.peerless2012:ass-kt:0.5.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.google.android.gms:play-services-cast-framework:22.0.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
