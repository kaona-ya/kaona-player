//! What the page may read through the asset protocol (`asset:` /
//! `http://asset.localhost`, `platform.fileUrl`).
//!
//! Until 26 Nov. 2026 the scope was `["**"]`: the page (or a script injected
//! into it) could read any file of the computer. It is now empty in
//! tauri.conf.json and opened here, from Rust, to what the app shows:
//!
//! - its own folders: the covers it writes (scan.rs, `<cache>/covers`), the
//!   songs kept offline (offline.rs, `<data>/offline`) and the films kept
//!   offline (Kaona Video's offline.rs, `<data>/video-offline`);
//! - the music folders of the library (`local_folders` of kaona.db) and Kaona
//!   Video's folders (`folders` of kaona-video.db), read here at start, before
//!   the page asks for anything, then again whenever the page scans or watches
//!   them (a network folder that was not there at start);
//! - for the films, mpv follows the same list (Kaona Video's mpv.rs), with the ones already opened before
//!   (`watch_history`) and the ones the app writes;
//! - a song opened from the system (Explorer, the Finder, a second launch:
//!   open_url.rs).
//!
//! Tauri opens the rest by itself, for the session: a folder or a file picked
//! in the dialog (tauri-plugin-dialog) and what is dropped on the window.
//!
//! Phones: on Android the app's own folder (its offline songs, KaonaDownloads)
//! and the phone's music root (media_access, android.rs). On the iPhone the
//! scope stays open: the system's sandbox already keeps the app to its own
//! folder and to the folders chosen in Files, whose path iOS only gives the
//! page (KaonaFolders, Swift), never Rust.
//!
//! Not a wall against the page itself: it can ask for a scan of any folder,
//! which opens it here. It keeps everything else of the disk out of reach of
//! a page that is not the app's (a frame has no IPC: capabilities), and out of
//! a mistake.

// The iPhone opens everything at start (below): the rest of this file is unused there.
#![cfg_attr(target_os = "ios", allow(dead_code))]

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, Runtime};

/// A folder and everything under it.
pub fn allow_dir<R: Runtime>(app: &AppHandle<R>, dir: &Path) {
    if dir.as_os_str().is_empty() || !dir.is_absolute() {
        return;
    }
    if let Err(e) = app.asset_protocol_scope().allow_directory(dir, true) {
        eprintln!("[kaona] asset scope {}: {e}", dir.display());
    }
}

/// One file (a song opened from the system: desktop only).
#[cfg_attr(mobile, allow(dead_code))]
pub fn allow_file<R: Runtime>(app: &AppHandle<R>, file: &Path) {
    if file.as_os_str().is_empty() || !file.is_absolute() {
        return;
    }
    if let Err(e) = app.asset_protocol_scope().allow_file(file) {
        eprintln!("[kaona] asset scope {}: {e}", file.display());
    }
}

/// The folders the page names (scan, watch): absolute paths only.
pub fn allow_dirs<R: Runtime>(app: &AppHandle<R>, dirs: &[String]) {
    for d in dirs {
        allow_dir(app, Path::new(d));
    }
}

/// The app's own folders, created first so that their real path (Windows:
/// `\\?\C:\…`, Android: `/data/data/…`) is the one the scope keeps.
fn own_dirs<R: Runtime>(app: &AppHandle<R>) -> Vec<PathBuf> {
    let p = app.path();
    let mut out = Vec::new();
    if let Ok(cache) = p.app_cache_dir() {
        out.push(cache.join("covers"));
    }
    if let Ok(data) = p.app_data_dir() {
        out.push(data.join("offline"));
        out.push(data.join("video-offline"));
    }
    out
}

/// The paths of one column of a database of the app, or nothing (no file yet,
/// no table yet: a first start). Never creates the file.
async fn column_of(db: PathBuf, query: &'static str) -> Vec<String> {
    use sqlx::{sqlite::SqliteConnectOptions, ConnectOptions, Connection, Row};
    if !db.is_file() {
        return Vec::new();
    }
    let Ok(mut conn) = SqliteConnectOptions::new().filename(&db).connect().await else { return Vec::new() };
    let rows = sqlx::query(query).fetch_all(&mut conn).await.unwrap_or_default();
    let _ = conn.close().await;
    rows.iter().filter_map(|r| r.try_get::<String, _>(0).ok()).collect()
}

/// The library's folders, as the databases hold them (tauri-plugin-sql keeps
/// them in the app's config folder).
fn saved_folders<R: Runtime>(app: &AppHandle<R>) -> Vec<String> {
    let Ok(dir) = app.path().app_config_dir() else { return Vec::new() };
    tauri::async_runtime::block_on(async move {
        let mut all = column_of(dir.join("kaona.db"), "select path from local_folders").await;
        all.extend(column_of(dir.join("kaona-video.db"), "select path from folders").await);
        all
    })
}

/// The films opened before from outside the folders (picked in the dialog, dropped): Kaona Video's « Reprendre »
/// opens them again. Their names only: nothing is looked for on the disk here.
#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
fn films_seen<R: Runtime>(app: &AppHandle<R>) -> Vec<PathBuf> {
    let Ok(dir) = app.path().app_config_dir() else { return Vec::new() };
    let seen = column_of(dir.join("kaona-video.db"), "select local_path from watch_history where source_kind = 'local' and local_path <> ''");
    tauri::async_runtime::block_on(seen).into_iter().map(PathBuf::from).collect()
}

pub fn setup<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "ios")]
    {
        allow_dir(app, Path::new("/"));
        return;
    }
    #[allow(unreachable_code)]
    {
        for dir in own_dirs(app) {
            let _ = std::fs::create_dir_all(&dir);
            allow_dir(app, &dir);
        }
        // Android: the app's own folder (KaonaDownloads keeps the offline songs in dataDir/offline).
        #[cfg(target_os = "android")]
        if let Some(root) = app.path().app_cache_dir().ok().and_then(|c| c.parent().map(Path::to_path_buf)) {
            allow_dir(app, &root);
        }
        allow_dirs(app, &saved_folders(app));
        #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
        crate::video::propose_films(films_seen(app));
    }
}

/// As a plugin, after tauri-plugin-sql (whose setup opens and migrates the
/// databases) and before any window: the first cover asked is already allowed.
pub fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("kaona-media-scope")
        .setup(|app, _api| {
            setup(app);
            Ok(())
        })
        .build()
}
