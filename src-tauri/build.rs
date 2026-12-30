// Kaolu Player: the commands of the plugin `video` (src/video.rs), Kaona
// Video's. tauri-build writes a permission for each and `video:default`,
// which allows them all (capabilities/default.json); a command that is not
// listed here is refused by the ACL.
const VIDEO_COMMANDS: &[&str] = &[
    "platform_info",
    "save_text_file",
    "scan_video_folders",
    "inspect_local_video",
    "local_media_info",
    "local_tools_status",
    "atelier_status",
    "atelier_identify",
    "atelier_free_space",
    "atelier_merge",
    "atelier_cancel",
    "atelier_reveal",
    "mpv_status",
    "mpv_display_hdr",
    "mpv_play",
    "mpv_command",
    "mpv_set_property",
    "mpv_get_property",
    "mpv_stop",
    "mpv_get_state",
    "lg_watch_configure",
    "lgtv_request",
    "lgtv_discover",
    "update_check",
    "update_install",
    "move_windows_off_screen",
    "offline_download_video",
    "offline_remove_video",
    "offline_download_status",
    "offline_cancel_download",
    "offline_inspect",
    "offline_read_text",
    "offline_pending",
    "offline_ack_download",
    "offline_free_space",
    "offline_storage_stats",
    "offline_clear_all",
    "smooth_local_status",
    "smooth_local_set",
    "smooth_local_prepare",
    "smooth_local_cancel",
    "prepare60_probe",
    "prepare60_add",
    "prepare60_list",
    "prepare60_control",
    // The Kaolu Account token of Video's frame, in the keychain (secret_store.rs VIDEO_SESSION).
    "session_secret_available",
    "session_secret_get",
    "session_secret_set",
    "session_secret_delete",
    // The tokens of its servers (secret_store.rs server_entry, Video's side only).
    "video_server_secret_get",
    "video_server_secret_set",
    "video_server_secret_delete",
];

// What src/video.rs includes of Kaona Video's Rust side, copied by
// scripts/vendor-video.mjs (generated, not in git).
const VIDEO_SOURCES: &[&str] = &["COMMIT", "migrations.rs", "offline.rs", "scan.rs"];

// fmp4.rs and mkv2mp4.rs are offline.rs's own modules (`#[path = "fmp4.rs"]
// mod fmp4;`), copied beside it only when that offline.rs names them: the Kaona
// Video of the iPhone (its branch `kaona-player`), whose films kept offline are
// MP4 files read through `kaonafilm:`. Kaona Video's main (Mac, Windows, Linux,
// the TV) has none of it: `kaona_video_film` says which one was vendored, and
// video.rs serves the protocol and its commands only then.
const VIDEO_FILM: &str = "fmp4.rs";

fn main() {
    // The iPhone widget's bridge (src/widget.rs) calls a Swift function of the
    // app target. The app links the static library and resolves it; the cdylib
    // Cargo also builds has no app around it, so that one symbol may stay
    // undefined there.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("ios") {
        println!("cargo:rustc-link-arg-cdylib=-Wl,-U,_kaona_widget_update");
        println!("cargo:rustc-link-arg-cdylib=-Wl,-U,_kaona_audio_command");
        // A film's download told to the system (src/video.rs, KaonaFond in KaonaActivities.swift).
        println!("cargo:rustc-link-arg-cdylib=-Wl,-U,_kaona_offline_event");
    }
    for name in VIDEO_SOURCES {
        if !std::path::Path::new("video-src").join(name).exists() {
            eprintln!(
                "src-tauri/video-src/{name} is missing: run `node scripts/vendor-video.mjs` (Kaona Video beside this repository, or KAONA_VIDEO_DIR)"
            );
            std::process::exit(1);
        }
    }
    println!("cargo:rustc-check-cfg=cfg(kaona_video_film)");
    if std::path::Path::new("video-src").join(VIDEO_FILM).exists() {
        println!("cargo:rustc-cfg=kaona_video_film");
    }
    // offline_free_space is the iPhone's Kaona Video only (its branch `kaona-player`):
    // Kaona Video's main, vendored for the Mac, Windows and Linux, keeps films as MP4
    // too (fmp4.rs) but has no such command.
    // The « Mode Smooth » local (Kaona Video's mpv.rs since 24 Nov.): its commands only when the vendored
    // mpv.rs has them, so that an older Kaona Video still builds.
    println!("cargo:rustc-check-cfg=cfg(kaona_video_smooth)");
    let mpv = std::fs::read_to_string(std::path::Path::new("video-src").join("mpv.rs")).unwrap_or_default();
    if mpv.contains("fn smooth_local_status") {
        println!("cargo:rustc-cfg=kaona_video_smooth");
    }
    // « Préparer en 60 i/s » (Kaona Video's prepare60.rs since 25 Nov.): only when it was vendored.
    println!("cargo:rustc-check-cfg=cfg(kaona_video_prepare60)");
    if std::path::Path::new("video-src").join("prepare60.rs").exists() {
        println!("cargo:rustc-cfg=kaona_video_prepare60");
    }
    println!("cargo:rustc-check-cfg=cfg(kaona_video_free_space)");
    let offline = std::fs::read_to_string(std::path::Path::new("video-src").join("offline.rs")).unwrap_or_default();
    if offline.contains("fn offline_free_space") {
        println!("cargo:rustc-cfg=kaona_video_free_space");
    }
    // Again when vendor-video.mjs copies another Kaona Video (tauri-build's own
    // rerun-if-changed lines would otherwise hide video-src/ from Cargo).
    println!("cargo:rerun-if-changed=video-src");
    // The addresses the app is built with (embed.rs, apk_host.rs): a change builds them again.
    println!("cargo:rerun-if-env-changed=KAONA_EMBED_HOSTS");
    println!("cargo:rerun-if-env-changed=KAONA_APK_HOSTS");
    // As tauri_build::build(), with the plugin `video` declared.
    let attributes = tauri_build::Attributes::new().plugin(
        "video",
        tauri_build::InlinedPlugin::new()
            .commands(VIDEO_COMMANDS)
            .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
    );
    if let Err(error) = tauri_build::try_build(attributes) {
        println!("{error:#}");
        std::process::exit(1);
    }
}
