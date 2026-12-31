//! Kaolu Player: Kaona Video's page lives in this app too, in a frame of the
//! main webview, and asks its Rust side for the commands it has in Kaona
//! Video. They are served here, as the plugin `video`: the page's
//! `invoke('x')` arrives as `plugin:video|x` (the web side renames it), so
//! Kaona Music's own commands of the same name (`platform_info`,
//! `save_text_file`, `update_check`, `update_install`) are left as they are.
//!
//! Where a whole module of Kaona Video stands alone it is Kaona Video's own
//! code, copied by `scripts/vendor-video.mjs` into `src-tauri/video-src/`
//! (generated, not in git; `video-src/COMMIT` says from which commit): the
//! local files (scan.rs), the films kept offline (offline.rs, in
//! `video-offline/` so Kaona Music's `offline/` stays its own) and the
//! migrations of `sqlite:kaona-video.db`. The commands of Kaona Video's lib.rs
//! are written again below, the same. What only a computer has (libmpv, the
//! LG television, the windows of a second screen) is Kaona Video's own code on
//! a computer (Windows, the Mac, Linux), vendored the same way (mpv.rs,
//! screen_sync.rs, winmove.rs, lgtv.rs; on the Mac Kaolu Player's own
//! mac_film.rs, where mpv draws in a view under the page at the screen's
//! pace; under Linux linux_render.rs, a GL area
//! under the page, and Kaona Video's own code answers « nothing » for the
//! screen's frequency and the second screen); on a phone it answers what
//! Kaona Video answers there.
//! The updater is Kaolu Player's own on a computer and on Android; an iPhone
//! has none (the App Store).
//! The television's watcher (veille.rs, vendored too) is Kaolu Player's own
//! since 13 Nov. (take_over_watcher), with Kaona Video's configuration.
//!
//! The names are listed three times: the functions, the handler at the end of
//! this file, and build.rs for their permissions (`video:default` in
//! capabilities/default.json). A command missing from build.rs is refused by
//! the ACL; one missing from the handler is « not found ».
//!
//! The vendored commands take `tauri::AppHandle` as it is (the default
//! runtime), so the plugin is for that runtime and not a generic one.

#[path = "../video-src/migrations.rs"]
mod migrations_src;
#[path = "../video-src/offline.rs"]
mod offline;
#[path = "../video-src/scan.rs"]
mod scan;
#[path = "../video-src/atelier.rs"]
mod atelier;

// A computer (Windows, the Mac, Linux): Kaona Video's player. mpv.rs asks for
// `crate::video::screen_sync`, on the Mac `crate::video::mac_render`, under
// Linux `crate::video::linux_render`.
#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
#[path = "../video-src/lgtv.rs"]
mod lgtv;
#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
#[path = "../video-src/mpv.rs"]
mod mpv;
#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
#[path = "../video-src/screen_sync.rs"]
mod screen_sync;
// « Préparer en 60 i/s » (Kaona Video's prepare60.rs): a film computed once at 59.94 fps (RIFE, NVENC), Windows
// with an Nvidia card in practice; its commands answer why not elsewhere.
#[cfg(all(any(windows, target_os = "macos", target_os = "linux"), kaona_video_prepare60))]
#[path = "../video-src/prepare60.rs"]
mod prepare60;
#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
#[path = "../video-src/winmove.rs"]
mod winmove;
// The Mac: mpv's render API into a view under the page, drawn at the
// screen's pace (Kaolu Player's own code since 15 Nov., in place of Kaona
// Video's mac_render.rs; mpv.rs calls it by that name).
#[cfg(target_os = "macos")]
#[path = "mac_film.rs"]
mod mac_render;
// Linux: mpv's render API into a GL area under the page (Kaolu Player's own code).
#[cfg(target_os = "linux")]
#[path = "linux_render.rs"]
pub(crate) mod linux_render;
#[cfg(windows)]
#[path = "../video-src/veille.rs"]
#[allow(dead_code)]
mod veille;

/// The migrations of `sqlite:kaona-video.db`, Kaona Video's own: a database
/// file beside `kaona.db`, never the same one.
pub use migrations_src::migrations;

/// The answer of the commands Kaona Video itself cannot serve on a phone and
/// for which it has no answer of its own to copy.
const UNAVAILABLE: &str = "non disponible dans Kaolu Player";

// Kaona Video's lib.rs.

/// As Kaona Video's: on an iPhone `{ os: "ios", arch: "aarch64", mobile: true }`.
/// The page starts on it (src/hosts/host-tauri.js). `distribution`: « msix » in the Microsoft Store
/// package, whose settings show no update button (packaging.rs).
#[tauri::command]
fn platform_info() -> serde_json::Value {
    serde_json::json!({
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "mobile": cfg!(any(target_os = "ios", target_os = "android")),
        "distribution": crate::packaging::distribution_channel(),
    })
}

/// The export of the films seen, for Letterboxd: the « Enregistrer » dialog opens here (files.rs), the page
/// names no path. Gives where it was written, `None` when the dialog is closed. `path` is the test build's
/// alone: its trials write their answer through this command (essai.rs).
#[cfg(desktop)]
#[tauri::command]
async fn save_text_file(
    app: tauri::AppHandle,
    suggested_name: Option<String>,
    path: Option<String>,
    contents: String,
) -> Result<Option<String>, String> {
    if let (true, Some(path)) = (cfg!(feature = "kaona-test"), path) {
        return write_csv(&path, contents).map(|_| Some(path));
    }
    crate::files::save_text_file(app, suggested_name.ok_or("nom de fichier manquant")?, contents).await
}

/// On a phone the page's dialog gives the path.
#[cfg(mobile)]
#[tauri::command]
fn save_text_file(path: String, contents: String) -> Result<(), String> {
    write_csv(&path, contents)
}

/// A `.csv`, nothing else.
fn write_csv(path: &str, contents: String) -> Result<(), String> {
    let target = std::path::Path::new(path);
    let is_csv = target
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("csv"))
        .unwrap_or(false);
    if !is_csv {
        return Err("seul un fichier .csv peut être enregistré ici".into());
    }
    std::fs::write(target, contents).map_err(|e| e.to_string())
}

/// Kaona Video's `update` on an iPhone: nothing to find, nothing to install.
#[cfg(target_os = "ios")]
#[tauri::command]
fn update_check() -> Result<Option<()>, String> {
    Ok(None)
}

#[cfg(target_os = "ios")]
#[tauri::command]
fn update_install() -> Result<(), String> {
    Err("pas de mise à jour sur mobile".into())
}

/// Réglages › « Rechercher une mise à jour » of the Video mode asks Kaona
/// Player's own updater, the same as the Music mode: update.rs on a computer,
/// android.rs on Android.
#[cfg(any(desktop, target_os = "android"))]
#[tauri::command]
async fn update_check(app: tauri::AppHandle) -> Result<Option<crate::update::UpdateInfo>, String> {
    crate::update::update_check(app).await
}

#[cfg(any(desktop, target_os = "android"))]
#[tauri::command]
async fn update_install(app: tauri::AppHandle) -> Result<(), String> {
    crate::update::update_install(app).await
}

// The LG television (lgtv.rs, veille.rs, winmove.rs): a computer's, vendored
// there (Windows, the Mac). These are their answers on a phone, and the
// watcher's on the Mac (Kaona Video's veille.rs does nothing there either).

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
async fn lgtv_discover() -> Result<Vec<String>, String> {
    Ok(Vec::new())
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
async fn lgtv_request(
    ip: String,
    key: Option<String>,
    requests: Vec<(String, serde_json::Value)>,
) -> Result<serde_json::Value, String> {
    let _ = (ip, key, requests);
    Err("pas de télé LG depuis un téléphone".into())
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
async fn move_windows_off_screen(hint: String) -> Result<u32, String> {
    let _ = hint;
    Ok(0)
}

#[cfg(not(windows))]
#[tauri::command]
fn lg_watch_configure(ip: String, key: String, input: String, enabled: bool) -> Result<(), String> {
    let _ = (ip, key, input, enabled);
    Ok(())
}

// ---------------------------------------------------------------- the television's watcher (Windows)

/// The installed Kaolu Player: the only one that writes the watcher's
/// configuration (Kaona Video's) and a « Run » value. A build of another
/// identifier (a test build) does nothing there.
#[cfg(windows)]
const PLAYER_ID: &str = "fr.lucasmoreau.kaonaplayer";
/// Kaona Video's own « Run » value for its watcher (its veille.rs).
#[cfg(windows)]
const VIDEO_RUN_VALUE: &str = "Kaona Video (veille de la TV)";
#[cfg(windows)]
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

/// Kaona Video's page sets the watcher (Réglages › the television): Kaona
/// Video's own code, which writes the configuration, the « Run » value
/// (Kaolu Player's) and starts it.
#[cfg(windows)]
#[tauri::command]
fn lg_watch_configure(app: tauri::AppHandle, ip: String, key: String, input: String, enabled: bool) -> Result<(), String> {
    if app.config().identifier != PLAYER_ID {
        return Ok(());
    }
    // The Microsoft Store package: no « Run » value (its exe under WindowsApps changes with each version).
    if crate::packaging::is_msix_packaged() {
        return if enabled { Err(crate::packaging::MSIX_STARTUP_REFUSED.into()) } else { Ok(()) };
    }
    veille::configure(&ip, &key, &input, enabled)
}

/// `kaolu-player.exe --veille-lg`: the watcher alone, without a window (lib.rs, first of all).
#[cfg(windows)]
pub fn watcher_asked() -> bool {
    std::env::args().any(|a| a == veille::ARG)
}
#[cfg(windows)]
pub fn run_watcher() {
    veille::run();
}

/// Kaolu Player takes the watcher over (Lucas, 13 Nov.: « on essaie d'oublier
/// Kaona Video »). Kaona Video's, set in Kaona Video, starts with Windows
/// under its « Run » value. Kaolu Player adds its own for the same
/// configuration and the same lock: whichever starts first watches, the other
/// stops at once, so Kaona Video can go. Its value pointing to an exe that is
/// gone (Kaona Video uninstalled) is taken away. In a thread, at each start of
/// the installed Kaolu Player; nothing when the watcher is off or not set.
#[cfg(windows)]
pub fn take_over_watcher(app: &tauri::AppHandle) {
    // Nor in the Microsoft Store package: it would point the « Run » value under WindowsApps.
    if app.config().identifier != PLAYER_ID || crate::packaging::is_msix_packaged() {
        return;
    }
    std::thread::spawn(|| {
        if let Err(e) = take_over_watcher_now() {
            eprintln!("[kaona] veilleur de la télé : {e}");
        }
    });
}
#[cfg(not(windows))]
pub fn take_over_watcher(_app: &tauri::AppHandle) {}

#[cfg(windows)]
fn reg(args: &[&str]) -> std::io::Result<std::process::Output> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    std::process::Command::new("reg").args(args).creation_flags(CREATE_NO_WINDOW).output()
}

#[cfg(windows)]
fn take_over_watcher_now() -> Result<(), String> {
    // Kaona Video gone, its value stays behind: Windows would try it at each start.
    if let Ok(out) = reg(&["query", RUN_KEY, "/v", VIDEO_RUN_VALUE]) {
        if out.status.success() {
            if let Some(exe) = run_target(&String::from_utf8_lossy(&out.stdout)) {
                if !std::path::Path::new(&exe).exists() {
                    let _ = reg(&["delete", RUN_KEY, "/v", VIDEO_RUN_VALUE, "/f"]);
                }
            }
        }
    }
    let dir = veille::config_dir().ok_or("dossier de configuration introuvable")?;
    let Ok(text) = std::fs::read_to_string(dir.join(veille::CONFIG_FILE)) else {
        return Ok(()); // never set: nothing to take over
    };
    let cfg: serde_json::Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let field = |k: &str| cfg[k].as_str().unwrap_or("").to_string();
    let (ip, key, input) = (field("ip"), field("key"), field("input"));
    if cfg["enabled"] == serde_json::json!(false) || ip.is_empty() || key.is_empty() || input.is_empty() {
        return Ok(()); // off, or not paired
    }
    let ours = reg(&["query", RUN_KEY, "/v", veille::RUN_VALUE]).map(|o| o.status.success()).unwrap_or(false);
    if ours {
        return Ok(());
    }
    // The same configuration written again, Kaolu Player's « Run » value, the watcher started now
    // (it stops at once while Kaona Video's holds the lock).
    veille::configure(&ip, &key, &input, true)
}

/// The exe of a « Run » value, from `reg query`'s line « name  REG_SZ  "C:\…\x.exe" --arg ».
#[cfg(any(windows, test))]
fn run_target(query: &str) -> Option<String> {
    let line = query.lines().find(|l| l.contains("REG_SZ"))?;
    let data = line.split_once("REG_SZ")?.1.trim();
    let exe = match data.strip_prefix('"') {
        Some(rest) => rest.split('"').next()?,
        None => data.split_whitespace().next()?,
    };
    (!exe.is_empty()).then(|| exe.to_string())
}

#[cfg(test)]
mod watcher_tests {
    use super::run_target;

    #[test]
    fn run_target_reads_the_exe() {
        let out = "\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\r\n    Kaona Video (veille de la TV)    REG_SZ    \"C:\\Users\\x\\AppData\\Local\\Kaona Video\\kaona-video.exe\" --veille-lg\r\n\r\n";
        assert_eq!(run_target(out).as_deref(), Some("C:\\Users\\x\\AppData\\Local\\Kaona Video\\kaona-video.exe"));
        assert_eq!(run_target("    v    REG_SZ    C:\\a\\b.exe --x").as_deref(), Some("C:\\a\\b.exe"));
        assert_eq!(run_target("ERROR: nothing"), None);
        assert_eq!(run_target("    v    REG_SZ    "), None);
    }
}

// libmpv (mpv.rs): a computer's, vendored there (Windows, the Mac). On a
// phone there is no libmpv to load, the page plays in its <video>
// (`nativeMpv` is false) and mpv.rs answers what follows: the state of a
// player that is not there, an error for what would start it.

/// mpv.rs's `win_hdr::query_or_set_hdr` off Windows, as `DisplayHdrInfo`: nothing is known of the
/// screen here (0: unknown), so nothing is said of it.
#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
fn display_hdr() -> serde_json::Value {
    serde_json::json!({
        "supported": false,
        "enabled": false,
        "bitsPerChannel": 0,
        "refreshHz": 0.0,
    })
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
fn no_mpv() -> String {
    format!("libmpv : {UNAVAILABLE}")
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn mpv_status() -> serde_json::Value {
    serde_json::json!({
        "available": false,
        "error": no_mpv(),
        "displayHdr": display_hdr(),
    })
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn mpv_display_hdr(enable: Option<bool>) -> serde_json::Value {
    let _ = enable;
    display_hdr()
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn mpv_play(url: String, options: Option<serde_json::Value>) -> Result<(), String> {
    let _ = (url, options);
    Err(no_mpv())
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn mpv_command(args: Vec<String>) -> Result<(), String> {
    let _ = args;
    Err(no_mpv())
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn mpv_set_property(name: String, value: String) -> Result<(), String> {
    let _ = (name, value);
    Err(no_mpv())
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn mpv_get_property(name: String) -> Result<Option<String>, String> {
    let _ = name;
    Err(no_mpv())
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn mpv_stop() -> Result<(), String> {
    Ok(())
}

/// The local Smooth mode (mpv.rs, VapourSynth in libmpv) exists on Windows only: a phone says so.
#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn smooth_local_status() -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "available": false, "reason": "local-indisponible" }))
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn smooth_local_set() -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "available": false, "reason": "local-indisponible" }))
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn smooth_local_prepare() -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "available": false, "reason": "local-indisponible" }))
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn smooth_local_cancel() -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "available": false, "reason": "local-indisponible" }))
}

/// « Préparer en 60 i/s » is a computer's (prepare60.rs): a phone says so (the page offers it on a computer only).
#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn prepare60_probe() -> Result<serde_json::Value, String> {
    Err("Préparer en 60 i/s : seulement sur ordinateur".into())
}
#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn prepare60_add() -> Result<serde_json::Value, String> {
    Err("Préparer en 60 i/s : seulement sur ordinateur".into())
}
#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn prepare60_list() -> Vec<serde_json::Value> {
    Vec::new()
}
#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn prepare60_control() -> Result<Vec<serde_json::Value>, String> {
    Err("Préparer en 60 i/s : seulement sur ordinateur".into())
}

/// mpv.rs's `MpvTelemetry` before any playback, libmpv not found.
#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn mpv_get_state() -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "available": false,
        "active": false,
        "paused": true,
        "timePos": 0.0,
        "duration": 0.0,
        "volume": 100.0,
        "muted": false,
        "speed": 1.0,
        "eof": false,
        "videoCodec": "",
        "videoFormat": "",
        "width": 0,
        "height": 0,
        "fps": 0.0,
        "renderedFps": 0.0,
        "colormatrix": "",
        "primaries": "",
        "gamma": "",
        "sigPeak": 0.0,
        "hwdec": "",
        "vo": "gpu-next",
        "dolbyVision": false,
        "hdrType": "",
        "aid": "",
        "sid": "",
        "subDelay": 0.0,
        "audioDelay": 0.0,
        "droppedFrames": 0,
        "videoBitrate": 0,
        "toneMapping": "bt.2446a",
        "videoFilter": "",
        "displayHdr": display_hdr(),
        "alignedHz": 0,
        "tracks": [],
    }))
}

// Asked by the page on Android only, and with no Rust side in Kaona Video:
// there they fail (« not found ») and src/hosts/android-video.js falls back on
// `{ usedBytes: 0, fileCount: 0 }` and `0`. Here they fail by name.

#[tauri::command]
fn offline_storage_stats() -> Result<serde_json::Value, String> {
    Err(UNAVAILABLE.into())
}

#[tauri::command]
fn offline_clear_all() -> Result<u32, String> {
    Err(UNAVAILABLE.into())
}

// iPhone: a film goes on downloading behind the lock screen or another app.
// offline.rs says what happens to a download (HostEvent, as JSON) to the Swift
// side (KaonaFond, Sources/kaona-app/KaonaActivities.swift), which holds iOS's
// continued processing task, its progress in the system, the notification and
// the journal; and the Swift side says here when iOS takes the hand back
// (the task expires, or is cancelled from the system): the downloads stop at
// their last whole segment and keep what resumes them. A film's original file
// (an MKV, offline.rs `remux`) is then converted on the iPhone (mkv2mp4.rs):
// the conversion says its progress each second too, and stopped there, only
// the conversion is done again the next time.

#[cfg(all(target_os = "ios", kaona_video_film))]
extern "C" {
    fn kaona_offline_event(json: *const std::os::raw::c_char);
}

#[cfg(all(target_os = "ios", kaona_video_film))]
fn offline_event(event: &offline::HostEvent) {
    let json = serde_json::to_string(event).ok().and_then(|j| std::ffi::CString::new(j).ok());
    if let Some(json) = json {
        // The Swift side copies the string before returning.
        unsafe { kaona_offline_event(json.as_ptr()) }
    }
}

/// Called by the Swift side: stop the download of this film (or all of them,
/// with an empty name) and keep what resumes it. The number of downloads told.
///
/// # Safety
/// `item_id` is null or a NUL-terminated string, read before returning.
#[cfg(all(target_os = "ios", kaona_video_film))]
#[no_mangle]
pub unsafe extern "C" fn kaona_offline_suspend(item_id: *const std::os::raw::c_char) -> u32 {
    let name = if item_id.is_null() { None } else { std::ffi::CStr::from_ptr(item_id).to_str().ok() };
    offline::suspend(name.filter(|n| !n.is_empty()))
}

/// The films kept offline are read by the page's <video> through `kaonafilm:`
/// and not `asset:`, whose answers stop at 1000 KiB: less than a 4K picture or
/// the tables of a long film (offline.rs). Answered off the main thread: one
/// answer reads up to 64 MiB of the file.
///
/// Only with a Kaona Video whose offline.rs keeps films as MP4 (fmp4.rs, its
/// branch `kaona-player`, the iPhone's): build.rs then sets `kaona_video_film`.
/// Kaona Video's main (Windows, Linux) has neither the protocol nor the six
/// commands of a download followed and cancelled; its page does not ask them.
#[cfg(kaona_video_film)]
fn film_protocol(ctx: tauri::UriSchemeContext<'_, tauri::Wry>, request: tauri::http::Request<Vec<u8>>, responder: tauri::UriSchemeResponder) {
    let app = ctx.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || responder.respond(offline::film_response(&app, &request)));
}

/// The plugin `video`, for the app's builder. Every name here is in build.rs.
#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    let builder = tauri::plugin::Builder::new("video").setup(|_app, _api| {
        #[cfg(all(target_os = "ios", kaona_video_film))]
        offline::set_observer(offline_event);
        Ok(())
    });
    #[cfg(kaona_video_film)]
    let builder = builder.register_asynchronous_uri_scheme_protocol("kaonafilm", film_protocol);
    builder
        .invoke_handler(tauri::generate_handler![
            #![plugin(video)]
            platform_info,
            save_text_file,
            scan::scan_video_folders,
            scan::inspect_local_video,
            scan::local_media_info,
            scan::local_tools_status,
            atelier::atelier_status,
            atelier::atelier_identify,
            atelier::atelier_free_space,
            atelier::atelier_merge,
            atelier::atelier_cancel,
            atelier::atelier_reveal,
            mpv_status,
            mpv_display_hdr,
            mpv_play,
            mpv_command,
            mpv_set_property,
            mpv_get_property,
            mpv_stop,
            mpv_get_state,
            smooth_local_status,
            smooth_local_set,
            smooth_local_prepare,
            smooth_local_cancel,
            prepare60_probe,
            prepare60_add,
            prepare60_list,
            prepare60_control,
            lg_watch_configure,
            lgtv_request,
            lgtv_discover,
            update_check,
            update_install,
            move_windows_off_screen,
            offline::offline_download_video,
            offline::offline_remove_video,
            #[cfg(kaona_video_film)]
            offline::offline_download_status,
            #[cfg(kaona_video_film)]
            offline::offline_cancel_download,
            #[cfg(kaona_video_film)]
            offline::offline_inspect,
            #[cfg(kaona_video_film)]
            offline::offline_read_text,
            #[cfg(kaona_video_film)]
            offline::offline_pending,
            #[cfg(kaona_video_film)]
            offline::offline_ack_download,
            #[cfg(kaona_video_free_space)]
            offline::offline_free_space,
            offline_storage_stats,
            offline_clear_all,
            crate::secret_store::session_secret_available,
            crate::secret_store::session_secret_get,
            crate::secret_store::session_secret_set,
            crate::secret_store::session_secret_delete,
            crate::secret_store::video_server_secret_get,
            crate::secret_store::video_server_secret_set,
            crate::secret_store::video_server_secret_delete
        ])
        .build()
}

/// The same plugin on a computer (Windows, the Mac, Linux): the same names,
/// libmpv, the television and the second screen served by Kaona Video's own
/// code (the television's watcher is Windows' only: elsewhere
/// lg_watch_configure is the phone's answer).
#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    use tauri::Manager;
    let builder = tauri::plugin::Builder::new("video").setup(|app, _api| {
        app.manage(mpv::MpvState::default());
        Ok(())
    });
    // As everywhere else (above): the films kept offline, read through `kaonafilm:`.
    #[cfg(kaona_video_film)]
    let builder = builder.register_asynchronous_uri_scheme_protocol("kaonafilm", film_protocol);
    builder
        .invoke_handler(tauri::generate_handler![
            #![plugin(video)]
            platform_info,
            save_text_file,
            scan::scan_video_folders,
            scan::inspect_local_video,
            scan::local_media_info,
            scan::local_tools_status,
            atelier::atelier_status,
            atelier::atelier_identify,
            atelier::atelier_free_space,
            atelier::atelier_merge,
            atelier::atelier_cancel,
            atelier::atelier_reveal,
            mpv::mpv_status,
            mpv::mpv_display_hdr,
            mpv::mpv_play,
            mpv::mpv_command,
            mpv::mpv_set_property,
            mpv::mpv_get_property,
            mpv::mpv_stop,
            mpv::mpv_get_state,
            #[cfg(kaona_video_smooth)]
            mpv::smooth_local_status,
            #[cfg(kaona_video_smooth)]
            mpv::smooth_local_set,
            #[cfg(kaona_video_smooth)]
            mpv::smooth_local_prepare,
            #[cfg(kaona_video_smooth)]
            mpv::smooth_local_cancel,
            #[cfg(kaona_video_prepare60)]
            prepare60::prepare60_probe,
            #[cfg(kaona_video_prepare60)]
            prepare60::prepare60_add,
            #[cfg(kaona_video_prepare60)]
            prepare60::prepare60_list,
            #[cfg(kaona_video_prepare60)]
            prepare60::prepare60_control,
            lg_watch_configure,
            lgtv::lgtv_request,
            lgtv::lgtv_discover,
            update_check,
            update_install,
            winmove::move_windows_off_screen,
            offline::offline_download_video,
            offline::offline_remove_video,
            #[cfg(kaona_video_film)]
            offline::offline_download_status,
            #[cfg(kaona_video_film)]
            offline::offline_cancel_download,
            #[cfg(kaona_video_film)]
            offline::offline_inspect,
            #[cfg(kaona_video_film)]
            offline::offline_read_text,
            #[cfg(kaona_video_film)]
            offline::offline_pending,
            #[cfg(kaona_video_film)]
            offline::offline_ack_download,
            #[cfg(kaona_video_free_space)]
            offline::offline_free_space,
            offline_storage_stats,
            offline_clear_all,
            crate::secret_store::session_secret_available,
            crate::secret_store::session_secret_get,
            crate::secret_store::session_secret_set,
            crate::secret_store::session_secret_delete,
            crate::secret_store::video_server_secret_get,
            crate::secret_store::video_server_secret_set,
            crate::secret_store::video_server_secret_delete
        ])
        .build()
}

/// Linux, Kaolu Player at its start (lib.rs): the window's layers, so that a
/// film's first play only adds its GL area under the page (linux_render.rs).
#[cfg(target_os = "linux")]
pub fn prepare_films(app: &tauri::AppHandle) {
    linux_render::prepare(app);
}

/// Films the app may open again (media_scope.rs, at start).
#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
pub fn propose_films(films: Vec<std::path::PathBuf>) {
    mpv::propose(films);
}

/// The main window leaves the screen for the tray (the menu bar on the Mac): a
/// film does not go on playing unseen. Its page reads the pause in mpv's state,
/// as any other.
#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
pub fn pause_film(app: &tauri::AppHandle) {
    use tauri::Manager;
    let Some(state) = app.try_state::<mpv::MpvState>() else { return };
    let playing = mpv::mpv_get_state(state).map(|t| t.active && !t.paused).unwrap_or(false);
    if playing {
        let _ = mpv::mpv_set_property(app.clone(), app.state::<mpv::MpvState>(), "pause".into(), "yes".into());
    }
}
#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
pub fn pause_film(_app: &tauri::AppHandle) {}

/// The app quits, or its main window is about to be destroyed: mpv goes first
/// (it draws in that window), and the screen has its frequency back (mpv.rs).
/// On the Mac its view under the page goes with it (mac_film.rs, on the main
/// thread, where window events and the app's exit are handled), under Linux
/// its GL area (linux_render.rs), the same way.
#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
pub fn shutdown(app: &tauri::AppHandle) {
    // « Préparer en 60 i/s » : the job in progress stops where it is (resumed later), before mpv goes.
    #[cfg(kaona_video_prepare60)]
    prepare60::shutdown(app);
    mpv::shutdown_for_exit(app);
}
#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
pub fn shutdown(_app: &tauri::AppHandle) {}

/// Kaolu Player is the main player (Lucas, 13 Nov.): on the Mac the installed
/// app takes the `kaona://` links (« Écouter ensemble ») from Kaona Music, as
/// its installer does on Windows. Both apps claim the scheme in their
/// Info.plist, so macOS is told which one answers: at each start of the
/// installed Kaolu Player (its own identifier, in an Applications folder),
/// when another app answers. Never a test build. The audio files stay as the
/// user chose them (Kaolu Player only offers itself, rank « Alternate »).
#[cfg(target_os = "macos")]
pub fn take_links(app: &tauri::AppHandle) {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use objc2_foundation::NSString;
    if app.config().identifier != "fr.lucasmoreau.kaonaplayer" {
        return;
    }
    // SAFETY: AppKit's shared objects, on the main thread (setup); every pointer is checked.
    unsafe {
        let bundle: *mut AnyObject = msg_send![class!(NSBundle), mainBundle];
        let me: *mut AnyObject = msg_send![bundle, bundleURL];
        if me.is_null() {
            return;
        }
        let path = |url: *mut AnyObject| -> String {
            if url.is_null() {
                return String::new();
            }
            let p: *mut AnyObject = msg_send![url, path];
            if p.is_null() {
                return String::new();
            }
            let s: *const std::os::raw::c_char = msg_send![p, UTF8String];
            if s.is_null() { String::new() } else { std::ffi::CStr::from_ptr(s).to_string_lossy().into_owned() }
        };
        let mine = path(me);
        let in_applications = std::path::Path::new(&mine)
            .parent()
            .and_then(|d| d.file_name())
            .is_some_and(|n| n == "Applications");
        if !in_applications {
            return;
        }
        let ws: *mut AnyObject = msg_send![class!(NSWorkspace), sharedWorkspace];
        let link = NSString::from_str("kaona://");
        let probe: *mut AnyObject = msg_send![class!(NSURL), URLWithString: &*link];
        if ws.is_null() || probe.is_null() {
            return;
        }
        let now: *mut AnyObject = msg_send![ws, URLForApplicationToOpenURL: probe];
        if path(now) == mine {
            return;
        }
        let scheme = NSString::from_str("kaona");
        let done = block2::RcBlock::new(|error: *mut AnyObject| {
            if !error.is_null() {
                eprintln!("[kaona] liens kaona:// : macOS a refusé");
            }
        });
        let _: () = msg_send![ws, setDefaultApplicationAtURL: me, toOpenURLsWithScheme: &*scheme, completionHandler: &*done];
    }
}

/// The Mac: the window changed size, mpv's view under the page is drawn again
/// at once (mpv asks for no frame while paused). Main thread (window events).
#[cfg(target_os = "macos")]
pub fn redraw() {
    mac_render::redraw();
}

/// The Mac: the window moved, maybe to another screen: the film follows its
/// refresh rate (mac_film.rs). Main thread (window events).
#[cfg(target_os = "macos")]
pub fn moved() {
    mac_render::moved();
}

/// The test build on the Mac (essai.rs): what the film's display link did, and
/// another swap interval to try (mac_film.rs).
#[cfg(all(target_os = "macos", debug_assertions))]
pub fn film_stats() -> String {
    mac_render::stats()
}
#[cfg(all(target_os = "macos", debug_assertions))]
pub fn film_swap_interval(value: i32) {
    mac_render::set_swap_interval(value);
}
