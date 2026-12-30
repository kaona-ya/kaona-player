//! Links and files that open Kaona on the desktop (Windows, macOS, Linux):
//! `kaoluplayer://ensemble/<room>#<token>` (or an older scheme, brand.rs), a friend's « Écouter ensemble »
//! (together.js), and a song opened with Kaona (a double click in the
//! Explorer or the Finder, « Ouvrir avec », drop.js plays it).
//! The scheme and the audio types are declared in tauri.windows.conf.json,
//! tauri.macos.conf.json and tauri.linux.conf.json (the installer registers
//! them on Windows, the bundle's Info.plist on the Mac, the .deb's .desktop
//! file on Linux; an AppImage registers the scheme itself at start), and in
//! Kaolu Player's tauri.player.*.conf.json: the main player takes them from
//! Kaona Music (video.rs take_links on the Mac, linux.rs take_kaona_types).
//!
//! What started Kaona, or reached the one already open (macOS: an Apple
//! event, file:// for a song; Windows and Linux: the arguments of the first
//! launch or of the second, through single-instance), waits here until the
//! page takes it: the page asks at start and again at each `open-url` event,
//! so none is lost or read twice. A song is handed over as its path.

use std::path::Path;
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, Runtime, State, Url};
use tauri_plugin_deep_link::DeepLinkExt;

#[derive(Default)]
pub struct Pending(Mutex<Vec<String>>);

/// The extensions of fileAssociations, as drop.js reads them.
const AUDIO: &[&str] = &["mp3", "flac", "wav", "m4a", "aac", "ogg", "opus", "aif", "aiff", "alac", "wma", "ape"];

fn is_audio(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| AUDIO.contains(&e.to_ascii_lowercase().as_str()))
}

/// What follows the scheme of a link of ours; None for anything else.
fn after_scheme(arg: &str) -> Option<&str> {
    crate::brand::SCHEMES.iter().find_map(|s| arg.strip_prefix(s))
}

/// « Musique | Vidéo » (app_switch.rs, docs/PONT-MUSIQUE-VIDEO.md): Kaona asked
/// to show itself where Kaona Video was. The window's business: the page
/// never gets this link.
pub fn is_switch(link: &str) -> bool {
    after_scheme(link).is_some_and(|rest| rest.starts_with("bascule"))
}

/// A link kept as it is, a song as its path; anything else is dropped.
fn wanted(arg: &str) -> Option<String> {
    if after_scheme(arg).is_some() {
        return (!is_switch(arg)).then(|| arg.to_string());
    }
    let path = if arg.starts_with("file://") {
        Url::parse(arg).ok()?.to_file_path().ok()?
    } else {
        Path::new(arg).to_path_buf()
    };
    (path.is_absolute() && is_audio(&path) && path.is_file()).then(|| path.to_string_lossy().into_owned())
}

/// The songs among a launch's arguments (Windows, Linux): the links go
/// through the deep-link plugin, which reads them itself.
fn songs_of(args: impl IntoIterator<Item = String>) -> Vec<String> {
    args.into_iter().filter(|a| after_scheme(a).is_none()).filter_map(|a| wanted(&a)).collect()
}

pub fn setup<R: Runtime>(app: &AppHandle<R>) {
    app.manage(Pending::default());
    // An AppImage has no package to declare the scheme: a .desktop file of
    // the user's, rewritten at each start (it moves with the AppImage).
    #[cfg(target_os = "linux")]
    if std::env::var_os("APPIMAGE").is_some() {
        if let Err(e) = app.deep_link().register_all() {
            eprintln!("[kaona] {} : {e}", crate::brand::SCHEMES.join(", "));
        }
    }
    if let Ok(Some(urls)) = app.deep_link().get_current() {
        let urls: Vec<String> = urls.iter().map(|u| u.to_string()).collect();
        // Opened by Kaona Video's « Musique »: the window starts where Kaona Video is.
        #[cfg(windows)]
        crate::app_switch::incoming(app, &urls);
        keep(app, urls);
    }
    #[cfg(not(target_os = "macos"))]
    keep(app, songs_of(std::env::args().skip(1)));
    let handle = app.clone();
    app.deep_link().on_open_url(move |event| {
        let urls: Vec<String> = event.urls().iter().map(|u| u.to_string()).collect();
        // « Musique | Vidéo »: the window comes where Kaona Video is, and that is all.
        #[cfg(windows)]
        if crate::app_switch::incoming(&handle, &urls) && urls.iter().all(|u| is_switch(u)) {
            return;
        }
        keep(&handle, urls);
        crate::tray::show_main(&handle);
        let _ = handle.emit("open-url", ());
    });
}

/// Kaona launched again with songs (single-instance, lib.rs): true if there
/// were some, now waiting for the page. Release builds only, as single-instance.
#[cfg_attr(debug_assertions, allow(dead_code))]
pub fn second_launch<R: Runtime>(app: &AppHandle<R>, argv: &[String]) -> bool {
    let songs = songs_of(argv.iter().skip(1).cloned());
    if songs.is_empty() {
        return false;
    }
    keep(app, songs);
    let _ = app.emit("open-url", ());
    true
}

fn keep<R: Runtime>(app: &AppHandle<R>, urls: Vec<String>) {
    let urls: Vec<String> = urls.iter().filter_map(|u| wanted(u)).collect();
    // A song opened from the system: readable by the page (media_scope.rs).
    for song in urls.iter().filter(|u| after_scheme(u).is_none()) {
        crate::media_scope::allow_file(app, Path::new(song));
    }
    if !urls.is_empty() {
        app.state::<Pending>().0.lock().unwrap().extend(urls);
    }
}

/// The links and songs not handled yet, handed over once.
#[tauri::command]
pub fn open_urls_take(pending: State<'_, Pending>) -> Vec<String> {
    std::mem::take(&mut *pending.0.lock().unwrap())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_and_songs() {
        let dir = std::env::temp_dir().join("kaona-open-url-test");
        std::fs::create_dir_all(&dir).unwrap();
        let song = dir.join("Un titre.FLAC");
        std::fs::write(&song, b"").unwrap();
        let text = dir.join("notes.txt");
        std::fs::write(&text, b"").unwrap();
        let song_s = song.to_string_lossy().into_owned();
        assert_eq!(wanted("kaona://ensemble/a#b").as_deref(), Some("kaona://ensemble/a#b"));
        for scheme in ["kaoluplayer", "kaoplayer"] {
            let link = format!("{scheme}://ensemble/a#b");
            assert_eq!(wanted(&link).as_deref(), Some(link.as_str()));
            assert_eq!(wanted(&format!("{scheme}x://ensemble/a#b")), None);
            assert_eq!(wanted(&format!("{scheme}://bascule?x=1")), None);
        }
        assert_eq!(wanted(&song_s).as_deref(), Some(song_s.as_str()));
        let url = Url::from_file_path(&song).unwrap().to_string();
        assert_eq!(wanted(&url).as_deref(), Some(song_s.as_str()));
        assert_eq!(wanted(&text.to_string_lossy()), None);
        assert_eq!(wanted("relative.flac"), None);
        assert_eq!(wanted("--kaona=next"), None);
        // « Musique | Vidéo » never reaches the page (app_switch.rs takes it).
        assert!(is_switch("kaona://bascule?x=10&y=10&w=1280&h=820&max=0"));
        assert!(!is_switch("kaona://ensemble/a#b"));
        assert_eq!(wanted("kaona://bascule?x=10&y=10&w=1280&h=820&max=0"), None);
        assert_eq!(songs_of(vec!["kaona://x".into(), "kaoplayer://x".into(), "kaoluplayer://x".into(), song_s.clone(), "--autostart".into()]), vec![song_s]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
