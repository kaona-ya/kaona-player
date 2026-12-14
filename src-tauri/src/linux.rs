//! Linux only: what the desktop calls Kaona.

use std::ffi::CString;
use std::os::raw::c_char;
use std::sync::OnceLock;

/// Kaona Player (Kaona Music's Rust with Kaona Video's page beside it), not
/// Kaona Music: its program is `kaona-player` (tauri.player.linux.conf.json,
/// mainBinaryName), Kaona Music's `kaona-app`. Read before Tauri starts, so
/// from the program's own name, as on Windows (startup.rs). Both can be
/// installed side by side: each keeps its own names on the desktop.
pub fn is_player() -> bool {
    static PLAYER: OnceLock<bool> = OnceLock::new();
    *PLAYER.get_or_init(|| {
        std::env::current_exe()
            .ok()
            .and_then(|p| p.file_stem().map(|s| s.to_string_lossy().to_ascii_lowercase()))
            .is_some_and(|s| s == "kaona-player")
    })
}

/// A test build under Xvfb (KAONA_WEBKIT_CONSOLE=1 in its environment): the
/// page's console, the shell's and its frames', in the program's output.
/// Nothing otherwise.
pub fn console_to_stdout(window: &tauri::WebviewWindow) {
    if std::env::var_os("KAONA_WEBKIT_CONSOLE").is_none() {
        return;
    }
    let _ = window.with_webview(|w| {
        use webkit2gtk::{SettingsExt, WebViewExt};
        if let Some(settings) = WebViewExt::settings(&w.inner()) {
            settings.set_enable_write_console_messages_to_stdout(true);
        }
    });
}

/// Kaona Player's desktop entry in its .deb: Tauri names it after productName
/// (tauri.player.conf.json); mpris.rs gives the same name to GNOME.
const PLAYER_DESKTOP_ID: &str = "Kaona Player.desktop";

/// Kaona Player opens the `kaona://` links (« Écouter ensemble ») and the
/// audio files, as on Windows (Lucas, 14 Nov. 2026). Its .deb's desktop entry
/// declares them (tauri.player.linux.conf.json: the scheme and
/// fileAssociations, as Kaona Music's), and each type it declares becomes its
/// own in the user's mimeapps.list (where GNOME's default applications are
/// written) when nothing opens that type yet or a Kaona app does: Kaona
/// Music's `Kaona.desktop`, an AppImage's `kaona-…-handler.desktop`. A type
/// another application opens stays with it, as Windows keeps the user's choice.
/// The scheme is looked at each start, as on the Mac (video.rs, take_links);
/// an audio type once (`default-types` in the config folder), so that a
/// later choice of the user's, Kaona Music again for FLAC say, is kept.
/// Only the installed Kaona Player (its entry launches this very program),
/// never a build beside it. An AppImage has no entry: the deep-link plugin
/// makes it the scheme's handler at each start (open_url.rs). Off the main
/// thread: GIO reads the desktop's files.
pub fn take_kaona_types(config_dir: std::path::PathBuf) {
    std::thread::spawn(move || {
        use gtk::gio::prelude::*;
        use gtk::gio::{AppInfo, DesktopAppInfo};
        let Some(ours) = DesktopAppInfo::new(PLAYER_DESKTOP_ID) else {
            return;
        };
        let real = |p: std::path::PathBuf| std::fs::canonicalize(p).ok();
        let launched = gtk::glib::find_program_in_path(ours.executable()).and_then(real);
        if launched.is_none() || launched != std::env::current_exe().ok().and_then(real) {
            return;
        }
        let file = config_dir.join("default-types");
        let mut seen: Vec<String> = std::fs::read_to_string(&file).unwrap_or_default().lines().map(str::to_string).collect();
        let before = seen.len();
        for t in ours.supported_types() {
            let scheme = t.starts_with("x-scheme-handler/");
            if !scheme && seen.iter().any(|s| s == t.as_str()) {
                continue;
            }
            let current = AppInfo::default_for_type(&t, false).and_then(|a| a.id());
            // Kaona Player already, but maybe only by the order of the desktop's files, which an update of
            // Kaona Music can change: an audio type, seen once, is written all the same; the scheme, seen
            // each start, only when another app answers.
            let mine = current.as_deref() == Some(PLAYER_DESKTOP_ID);
            if takes(current.as_deref()) && !(scheme && mine) {
                match ours.set_as_default_for_type(&t) {
                    Ok(()) => eprintln!("[kaona] {t} : ouvert par Kaona Player (avant : {})", current.as_deref().unwrap_or("rien")),
                    Err(e) => {
                        eprintln!("[kaona] {t} : {e}");
                        continue;
                    }
                }
            }
            if !scheme {
                seen.push(t.to_string());
            }
        }
        if seen.len() != before {
            let _ = std::fs::create_dir_all(&config_dir);
            let _ = std::fs::write(&file, seen.join("\n") + "\n");
        }
    });
}

/// Whether a type is Kaona Player's to take, by the application that opens it
/// now (its desktop id): nothing, or a Kaona app (Kaona Player itself
/// included); never another one.
fn takes(current: Option<&str>) -> bool {
    current.map_or(true, |id| id.to_ascii_lowercase().starts_with("kaona"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn types_taken_from_kaona_music_only() {
        assert!(takes(None), "nothing opens it yet");
        assert!(takes(Some("Kaona.desktop")), "Kaona Music's .deb");
        assert!(takes(Some("kaona-app-handler.desktop")), "Kaona Music's AppImage");
        assert!(takes(Some("kaona-player-handler.desktop")), "Kaona Player's AppImage");
        assert!(takes(Some(PLAYER_DESKTOP_ID)), "Kaona Player's, maybe by the files' order only: written");
        assert!(!takes(Some("vlc.desktop")), "another player chosen: kept");
        assert!(!takes(Some("org.gnome.Rhythmbox3.desktop")));
    }
}

/// The name the desktop shows.
pub fn app_name() -> &'static str {
    if is_player() {
        "Kaona Player"
    } else {
        "Kaona Music"
    }
}

#[link(name = "glib-2.0")]
extern "C" {
    fn g_set_application_name(name: *const c_char);
}

extern "C" {
    fn setlocale(category: std::os::raw::c_int, locale: *const c_char) -> *mut c_char;
}
/// glibc's LC_NUMERIC.
const LC_NUMERIC: std::os::raw::c_int = 1;

/// Kaona Player: libmpv refuses to start (mpv_create gives nothing, « Non-C
/// locale detected ») unless numbers are read the C way, and GTK set the
/// user's locale for all of them at its start (fr_FR: a decimal comma). Set
/// back for numbers only, on the main thread, before any film (lib.rs setup),
/// as GTK players of mpv do (Celluloid). The page formats its numbers itself
/// (Intl), and the words stay in the user's language.
pub fn numbers_for_mpv() {
    // SAFETY: a static C string; called once on the main thread, before mpv's threads exist.
    unsafe { setlocale(LC_NUMERIC, c"C".as_ptr()) };
}

/// « Kaona Music » in GNOME's media controls (WebKit's MPRIS « Identity »)
/// and as the tray icon's title (libayatana): both read
/// g_get_application_name(), which was the binary's name, « kaona-app ».
/// Before any webview: WebKit hands the name to its web process at its start.
/// The window's class (prgname, `StartupWMClass`) stays « kaona-app »
/// (« kaona-player » for Kaona Player: its .desktop says so).
pub fn set_app_name() {
    if let Ok(name) = CString::new(app_name()) {
        // SAFETY: a valid C string; GLib copies it.
        unsafe { g_set_application_name(name.as_ptr()) };
    }
}
